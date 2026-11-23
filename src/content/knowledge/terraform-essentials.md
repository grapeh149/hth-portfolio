---
title: "Terraform in practice: state, plans you can trust, modules, refactoring without destroying, and drift"
summary: How Terraform decides what to change, a project layout with remote state and locking on S3, reading a plan before it hurts, for_each instead of count, modules, moving and importing resources safely, keeping secrets out of state, testing with mocks, running it in CI, and fixing drift and stuck locks.
category: iac
tags: [Terraform, IaC, AWS, CI/CD, State]
created: 2026-11-22
---

For anyone who manages cloud infrastructure with Terraform; it assumes basic AWS ([AWS core services](/knowledge/aws-core-services/)). Everything here was run with Terraform 1.17.2 and the AWS provider 6.73, re-checked on 2026-11-23: the configuration passes `terraform validate` and `terraform fmt`, the tests pass `terraform test` with a mock provider, and the plan output below comes from real runs. Nothing was applied to a real AWS account. OpenTofu, the open-source fork, accepts the same configuration for nearly all of it.

## How Terraform decides what to change

- **Configuration** (`.tf` files) describes what you want.
- **State** records what Terraform created: which resource address (`aws_subnet.private["ap-southeast-1a"]`) corresponds to which real object (`subnet-0abc…`), plus the attributes it last saw.
- **`plan`** refreshes the state from the real infrastructure, compares it with the configuration, and lists the API calls it would make. **`apply`** makes them, in dependency order (Terraform builds a graph from the references between resources).
- Terraform only manages what's in its state. A resource created by hand doesn't exist for it; a resource removed from state is forgotten but keeps running.

```plaintext
 .tf files          state             real infrastructure
 (what you want)    (what Terraform   (what the cloud API
                     created)          reports)
      │                  │                   │
      └──────────────────┼───────────────────┘
                         ▼
 plan:  refresh the state from the API, compare it with
        the .tf files, list the calls to make
                         ▼
 apply: make those calls in dependency order,
        then write the new state
```

Consequences that matter: the state is the most important file in the project, two people applying at once can corrupt it, and anyone who can read it can read every secret in it.

## A project layout

```text
network/
├── versions.tf         # Terraform and provider versions, backend
├── variables.tf
├── main.tf
├── outputs.tf
├── tests/
│   └── network.tftest.hcl
├── prod.tfvars
└── .terraform.lock.hcl # commit this: exact provider versions and checksums
```

```hcl
# versions.tf
terraform {
  required_version = ">= 1.11"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  backend "s3" {
    bucket       = "mycompany-terraform-state"
    key          = "prod/network/terraform.tfstate"
    region       = "ap-southeast-1"
    encrypt      = true
    use_lockfile = true # S3-native locking; no DynamoDB table needed
  }
}

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Environment = var.environment
      ManagedBy   = "terraform"
      Repository  = "gitlab.example.com/infra/network"
    }
  }
}
```

- **Pin versions.** `~> 6.0` allows any 6.x provider but not 7.0, which may contain breaking changes. Commit `.terraform.lock.hcl` so everyone and CI use exactly the same provider build; `terraform init -upgrade` updates it deliberately.
- **Remote state with locking.** The S3 backend can lock with a lock file in the bucket itself (`use_lockfile = true`, Terraform 1.10+). The older DynamoDB table locking is deprecated. Turn on versioning for the state bucket (a bad write can then be undone), keep Block Public Access on, and allow only the CI role and a few admins to read it.
- **`default_tags`** puts the same tags on every resource the provider creates, which makes cost reports and "who owns this?" questions answerable.
- **Never commit** `.terraform/`, `*.tfstate` or `*.tfvars` files that contain secrets.

**Split state by blast radius.** One state per environment and per component (`prod/network`, `prod/database`, `staging/network`…) keeps plans fast and limits what one mistake can destroy. Separate directories per environment are easier to reason about than workspaces, because the backend, variables and even provider versions can differ and are visible in the repository.

## Variables with guardrails, and for_each

```hcl
# variables.tf
variable "region" {
  type    = string
  default = "ap-southeast-1"
}

variable "environment" {
  type = string
}

variable "vpc_cidr" {
  type = string
  validation {
    condition     = can(cidrnetmask(var.vpc_cidr)) && endswith(var.vpc_cidr, "/16")
    error_message = "vpc_cidr must be a /16, for example 10.20.0.0/16."
  }
}

variable "azs" {
  type = list(string)
}
```

```hcl
# main.tf
locals {
  # "ap-southeast-1a" => 0, "ap-southeast-1b" => 1, ...: stable keys for for_each
  azs = { for i, az in var.azs : az => i }
}

resource "aws_vpc" "main" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = { Name = "${var.environment}-vpc" }
}

resource "aws_subnet" "public" {
  for_each          = local.azs
  vpc_id            = aws_vpc.main.id
  availability_zone = each.key
  cidr_block        = cidrsubnet(var.vpc_cidr, 8, each.value) # /24
  tags              = { Name = "${var.environment}-public-${each.key}" }
}

resource "aws_subnet" "private" {
  for_each          = local.azs
  vpc_id            = aws_vpc.main.id
  availability_zone = each.key
  cidr_block        = cidrsubnet(var.vpc_cidr, 3, 1 + each.value) # /19
  tags              = { Name = "${var.environment}-app-${each.key}" }
}
```

This is the subnet plan from [Designing a VPC](/knowledge/vpc-design/#subnets-tiers--availability-zones), computed instead of typed.

**Use `for_each`, not `count`, for anything that has an identity.** With `count`, resources are addressed by position. Removing the first item of a list shifts every index after it. Tested with three items (`an`, `binh`, `chi`) and then removing `an`:

```text
# count
  # terraform_data.user[0] will be updated in-place
      ~ input  = "an" -> "binh"
  # terraform_data.user[1] will be updated in-place
      ~ input  = "binh" -> "chi"
  # terraform_data.user[2] will be destroyed
  # (because index [2] is out of range for count)

# for_each
  # terraform_data.user["an"] will be destroyed
  # (because key ["an"] is not in for_each map)
Plan: 0 to add, 0 to change, 1 to destroy.
```

With real infrastructure, "updated in-place" is often "must be replaced": every subnet or instance after the removed one gets recreated. `count` is fine for "zero or one" (`count = var.enable_bastion ? 1 : 0`) and for truly identical copies.

## Reading a plan before it hurts

```bash
terraform fmt -check -recursive
terraform init -input=false
terraform validate
terraform plan -input=false -out=tfplan -var-file=prod.tfvars
terraform show -no-color tfplan > plan.txt     # attach to the merge request
terraform apply -input=false tfplan            # applies exactly what was reviewed
```

| Symbol | Meaning |
|---|---|
| `+` | create |
| `~` | update in place |
| `-` | destroy |
| `-/+` | **destroy, then create a replacement** |
| `+/-` | create the replacement first, then destroy (`create_before_destroy`) |
| `<=` | read a data source |

The line to look for is `-/+ … must be replaced`, with `# forces replacement` next to the attribute that causes it. Changing an attribute the cloud API can't modify in place (a subnet's CIDR, an RDS instance's identifier, many names) recreates the resource; for a database or a volume, that means losing its data. Always read the `Plan: X to add, Y to change, Z to destroy` line, and stop if Z is not what you expect.

Protection for what must never be deleted:

```hcl
resource "aws_s3_bucket" "state" {
  bucket = "mycompany-terraform-state"

  lifecycle {
    prevent_destroy = true # plan fails instead of deleting this bucket
  }
}
```

Add `deletion_protection = true` on databases and load balancers as well; it is enforced by AWS, so it also stops a click in the console.

## Modules

- A module is a directory of `.tf` files with variables as inputs and outputs as results. Every directory you run Terraform in is the root module.
- Write a module when the same group of resources appears several times with different inputs (a service with its ALB target group, security group and alarms). Don't wrap a single resource in a module.
- Pin module sources: a registry version (`version = "~> 6.0"`) or a git tag (`source = "git::https://gitlab.example.com/infra/modules.git//vpc?ref=v1.4.0"`), never a branch.
- The community `terraform-aws-modules` collection (VPC, EKS, RDS, …) is a good starting point and a good place to learn patterns, even if you write your own.

## Refactoring without destroying anything

Renaming a resource or moving it into a module changes its address, and without help Terraform plans to destroy the old address and create the new one. Declare the move instead:

```hcl
moved {
  from = terraform_data.user
  to   = terraform_data.member
}
```

The plan then shows `# terraform_data.user["an"] has moved to terraform_data.member["an"]` and `Plan: 0 to add, 0 to change, 0 to destroy` (if the moved resource also changes, its entry is marked `# (moved from …)` instead). Keep `moved` blocks until every state that used the old address has been applied.

Bringing an existing resource under Terraform, and letting go of one:

```hcl
# Adopt a bucket that was created by hand
import {
  to = aws_s3_bucket.logs
  id = "mycompany-logs"
}

resource "aws_s3_bucket" "logs" {
  bucket = "mycompany-logs"
}

# Stop managing an instance without destroying it
removed {
  from = aws_instance.legacy

  lifecycle {
    destroy = false
  }
}
```

`terraform plan -generate-config-out=generated.tf` writes a starting configuration for `import` blocks that don't have one yet (still marked experimental; review and clean up what it generates). The command-line equivalents, `terraform state mv`, `terraform state rm` and `terraform import`, change state directly without a plan to review, so prefer the blocks. To force one resource to be recreated, use `terraform apply -replace='aws_instance.web'`.

## Secrets and state

`sensitive = true` hides a value in plan output and logs, **but it is still stored in plain text in the state**. Ways to keep secrets out of state altogether:

```hcl
resource "aws_db_instance" "main" {
  identifier                  = "app-prod"
  engine                      = "postgres"
  engine_version              = "17"
  instance_class              = "db.t4g.medium"
  allocated_storage           = 50
  storage_type                = "gp3"
  username                    = "app_admin"
  manage_master_user_password = true # the password lives in Secrets Manager, never in the state
  deletion_protection         = true
  final_snapshot_identifier   = "app-prod-final"

  lifecycle {
    ignore_changes = [engine_version] # minor upgrades applied by RDS shouldn't show up as drift
  }
}
```

- **Let the service own the secret**: `manage_master_user_password = true` makes RDS generate the password and store it in Secrets Manager; applications read it from there.
- **Write-only arguments** (Terraform 1.11+): `password_wo` is sent to the API but never saved in state or plan. Combine it with an `ephemeral` resource that reads the value at apply time, and bump `password_wo_version` when you want to push a new one:

```hcl
ephemeral "aws_secretsmanager_secret_version" "reporting" {
  secret_id = "prod/reporting/db"
}

resource "aws_db_instance" "reporting" {
  identifier          = "reporting"
  engine              = "postgres"
  instance_class      = "db.t4g.small"
  allocated_storage   = 20
  username            = "report_admin"
  password_wo         = ephemeral.aws_secretsmanager_secret_version.reporting.secret_string
  password_wo_version = 1 # bump to push a new password
  skip_final_snapshot = true
}
```

- Pass credentials to Terraform itself through the environment or a role (OIDC in CI), never in `.tf` or committed `.tfvars` files.

## Testing

`terraform test` runs plans or applies against test cases, and `mock_provider` (Terraform 1.7+) fakes the provider, so no cloud account is needed:

```hcl
# tests/network.tftest.hcl
mock_provider "aws" {}

variables {
  environment = "test"
  vpc_cidr    = "10.20.0.0/16"
  azs         = ["ap-southeast-1a", "ap-southeast-1b", "ap-southeast-1c"]
}

run "subnets_follow_the_plan" {
  command = plan

  assert {
    condition     = length(aws_subnet.public) == 3
    error_message = "Expected one public subnet per AZ."
  }

  assert {
    condition     = aws_subnet.private["ap-southeast-1b"].cidr_block == "10.20.64.0/19"
    error_message = "The app subnet in AZ b should be 10.20.64.0/19."
  }
}

run "rejects_a_vpc_that_is_not_a_16" {
  command = plan

  variables {
    vpc_cidr = "10.20.0.0/20"
  }

  expect_failures = [var.vpc_cidr]
}
```

```text
tests/network.tftest.hcl... in progress
  run "subnets_follow_the_plan"... pass
  run "rejects_a_vpc_that_is_not_a_16"... pass
tests/network.tftest.hcl... tearing down
tests/network.tftest.hcl... pass

Success! 2 passed, 0 failed.
```

Add static checks too: `tflint` for provider-specific mistakes, and a configuration scanner (Trivy, Checkov) for insecure settings such as public buckets or open security groups.

## Terraform in CI

- **Merge request**: `fmt -check`, `validate`, `test`, then `plan -out=tfplan`; publish the plan text in the merge request for review.
- **Main branch**: `apply tfplan` from the same pipeline, behind a manual approval for production, with `resource_group` so applies never overlap ([GitLab details](/knowledge/gitlab-ci-runners/#deployments-and-rollback)).
- **Credentials**: OIDC to an IAM role, separate roles for plan (read-only) and apply.
- **Scheduled drift detection**: a nightly `terraform plan -detailed-exitcode` (exit code 2 means changes are pending) that alerts when production no longer matches the code.

## Drift, locks and other trouble

- **Someone changed something in the console.** The next plan wants to undo it. Decide which side is right: put the change into code, or apply to revert it. `terraform apply -refresh-only` accepts the real-world values into state without changing infrastructure. For attributes managed by something else (an autoscaler's desired count, tags added by another tool), use `lifecycle { ignore_changes = [...] }`.
- **`Error acquiring the state lock`.** Another run holds the lock, or a run crashed and left it behind. Check that no plan or apply is still running (CI jobs included), then `terraform force-unlock LOCK_ID` with the ID from the error message. Never unlock while another run might be writing.
- **`… already exists`** on create: the resource exists outside the state. Import it rather than deleting it.
- **A plan that wants to replace something important**: find the attribute marked `# forces replacement`. It's often a default that changed in a provider upgrade, or a value computed from something that changed. Revert, use `ignore_changes`, or plan a migration.
- **Provider upgrades**: read the provider's upgrade guide before raising a major version, run `terraform init -upgrade`, and expect to adjust configuration.
- **Debugging**: `TF_LOG=DEBUG terraform plan` shows the API calls; `terraform state list` and `terraform state show ADDRESS` show what Terraform believes.

## Going further

- **OpenTofu**: the open-source fork, compatible for most configurations, with extras such as client-side state encryption.
- **Orchestration**: Terragrunt for many small states with shared configuration; Atlantis or HCP Terraform for pull-request-driven plans and applies.
- **Policy as code**: OPA/Conftest or Sentinel to block plans that open `0.0.0.0/0` or create unencrypted storage.
- **Larger refactors**: `terraform_remote_state` versus passing outputs through a parameter store; splitting and merging states.
- **Stacks and components** in HCP Terraform for deploying the same configuration to many environments and regions.

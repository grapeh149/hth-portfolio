---
title: "Terraform thực chiến: state, plan đáng tin, module, refactor không phá huỷ, và drift"
summary: Terraform quyết định thay đổi gì, cấu trúc project với remote state và khoá trên S3, đọc plan trước khi gây hại, for_each thay cho count, module, di chuyển và import resource an toàn, giữ secret khỏi state, test bằng mock, chạy trong CI, và xử lý drift cùng lock bị kẹt.
---

Dành cho người quản lý hạ tầng cloud bằng Terraform; bài giả định bạn biết AWS cơ bản ([Các dịch vụ AWS cốt lõi](/vi/knowledge/aws-core-services/)). Mọi thứ trong bài đã được chạy với Terraform 1.17.2 và AWS provider 6.73, kiểm lại ngày 23/11/2026, không apply lên account AWS thật nào: cấu hình qua được `terraform validate` và `terraform fmt`, các test qua được `terraform test` với mock provider, và output plan bên dưới lấy từ các lần chạy thật. OpenTofu, bản fork mã nguồn mở, nhận gần như toàn bộ cấu hình này.

## Terraform quyết định thay đổi gì như thế nào

- **Cấu hình** (các file `.tf`) mô tả thứ bạn muốn.
- **State** ghi lại những gì Terraform đã tạo: địa chỉ resource nào (`aws_subnet.private["ap-southeast-1a"]`) ứng với object thật nào (`subnet-0abc…`), cùng các thuộc tính nó thấy lần gần nhất.
- **`plan`** làm mới state từ hạ tầng thật, so với cấu hình, và liệt kê các lời gọi API sẽ thực hiện. **`apply`** thực hiện chúng theo thứ tự phụ thuộc (Terraform dựng một đồ thị từ các tham chiếu giữa resource).
- Terraform chỉ quản lý những gì có trong state. Resource tạo bằng tay không tồn tại với nó; resource bị gỡ khỏi state thì bị quên nhưng vẫn chạy.

```plaintext
 file .tf           state             hạ tầng thật
 (thứ bạn muốn)     (thứ Terraform    (thứ API cloud
                     đã tạo)           báo về)
      │                  │                   │
      └──────────────────┼───────────────────┘
                         ▼
 plan:  làm mới state từ API, so với các file .tf,
        liệt kê các lệnh gọi cần làm
                         ▼
 apply: thực hiện các lệnh gọi đó theo thứ tự phụ thuộc,
        rồi ghi state mới
```

Hệ quả quan trọng: state là file quan trọng nhất của project, hai người cùng apply có thể làm hỏng nó, và ai đọc được state là đọc được mọi secret bên trong.

## Cấu trúc project

```text
network/
├── versions.tf         # phiên bản Terraform và provider, backend
├── variables.tf
├── main.tf
├── outputs.tf
├── tests/
│   └── network.tftest.hcl
├── prod.tfvars
└── .terraform.lock.hcl # commit file này: phiên bản provider chính xác và checksum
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
    use_lockfile = true # khoá bằng chính S3; không cần bảng DynamoDB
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

- **Ghim phiên bản.** `~> 6.0` cho phép mọi provider 6.x nhưng không cho 7.0, bản có thể phá vỡ tương thích. Commit `.terraform.lock.hcl` để mọi người và CI dùng đúng cùng một bản build provider; `terraform init -upgrade` cập nhật nó một cách có chủ đích.
- **Remote state có khoá.** S3 backend khoá được bằng một lock file trong chính bucket (`use_lockfile = true`, Terraform 1.10+). Cách khoá cũ bằng bảng DynamoDB đã bị deprecated. Bật versioning cho bucket chứa state (ghi hỏng thì còn lấy lại được), giữ Block Public Access, và chỉ cho role của CI cùng vài admin đọc nó.
- **`default_tags`** gắn cùng bộ tag cho mọi resource provider tạo ra, giúp trả lời được báo cáo chi phí và câu "cái này của ai?".
- **Không bao giờ commit** `.terraform/`, `*.tfstate` hay các file `*.tfvars` có chứa secret.

**Chia state theo phạm vi ảnh hưởng.** Mỗi môi trường và mỗi thành phần một state (`prod/network`, `prod/database`, `staging/network`…) giữ plan nhanh và giới hạn những gì một sai lầm có thể phá. Thư mục riêng cho từng môi trường dễ nắm bắt hơn workspace, vì backend, biến và thậm chí phiên bản provider có thể khác nhau và đều hiện rõ trong repo.

## Biến có hàng rào, và for_each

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
  # "ap-southeast-1a" => 0, "ap-southeast-1b" => 1, ...: key ổn định cho for_each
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

Đây chính là phương án subnet trong [Thiết kế VPC](/vi/knowledge/vpc-design/), được tính ra thay vì gõ tay.

**Dùng `for_each`, không dùng `count`, cho mọi thứ có danh tính riêng.** Với `count`, resource được đánh địa chỉ theo vị trí. Xoá phần tử đầu tiên của danh sách sẽ đẩy lệch mọi chỉ số phía sau. Thử với ba phần tử (`an`, `binh`, `chi`) rồi xoá `an`:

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

Với hạ tầng thật, "updated in-place" thường là "must be replaced": mọi subnet hay instance đứng sau phần tử bị xoá đều bị tạo lại. `count` chỉ ổn cho trường hợp "có hoặc không" (`count = var.enable_bastion ? 1 : 0`) và cho các bản sao giống hệt nhau thật sự.

## Đọc plan trước khi nó gây hại

```bash
terraform fmt -check -recursive
terraform init -input=false
terraform validate
terraform plan -input=false -out=tfplan -var-file=prod.tfvars
terraform show -no-color tfplan > plan.txt     # đính kèm vào merge request
terraform apply -input=false tfplan            # apply đúng những gì đã được review
```

| Ký hiệu | Ý nghĩa |
|---|---|
| `+` | tạo mới |
| `~` | cập nhật tại chỗ |
| `-` | huỷ |
| `-/+` | **huỷ, rồi tạo bản thay thế** |
| `+/-` | tạo bản thay thế trước, rồi mới huỷ (`create_before_destroy`) |
| `<=` | đọc một data source |

Dòng cần tìm là `-/+ … must be replaced`, với `# forces replacement` bên cạnh thuộc tính gây ra nó. Đổi một thuộc tính mà API của cloud không sửa tại chỗ được (CIDR của subnet, identifier của RDS instance, nhiều loại tên) sẽ tạo lại resource; với database hay volume, điều đó nghĩa là mất dữ liệu. Luôn đọc dòng `Plan: X to add, Y to change, Z to destroy`, và dừng lại nếu Z không như mong đợi.

Bảo vệ những thứ tuyệt đối không được xoá:

```hcl
resource "aws_s3_bucket" "state" {
  bucket = "mycompany-terraform-state"

  lifecycle {
    prevent_destroy = true # plan báo lỗi thay vì xoá bucket này
  }
}
```

Thêm `deletion_protection = true` cho database và load balancer nữa; thuộc tính này do AWS thực thi, nên chặn được cả một cú click trên console.

## Module

- Module là một thư mục các file `.tf`, với biến làm đầu vào và output làm kết quả. Thư mục nào bạn chạy Terraform trong đó là root module.
- Viết module khi cùng một nhóm resource lặp lại nhiều lần với đầu vào khác nhau (một service cùng target group ALB, security group và alarm của nó). Đừng bọc một resource đơn lẻ trong module.
- Ghim nguồn module: phiên bản trên registry (`version = "~> 6.0"`) hoặc git tag (`source = "git::https://gitlab.example.com/infra/modules.git//vpc?ref=v1.4.0"`), không bao giờ trỏ vào branch.
- Bộ `terraform-aws-modules` của cộng đồng (VPC, EKS, RDS, …) là điểm xuất phát tốt và là nơi tốt để học các mẫu thiết kế, kể cả khi bạn tự viết module riêng.

## Refactor mà không phá huỷ gì

Đổi tên resource hay chuyển nó vào module làm thay đổi địa chỉ, và nếu không được báo trước, Terraform sẽ lên kế hoạch huỷ địa chỉ cũ rồi tạo địa chỉ mới. Hãy khai báo việc di chuyển:

```hcl
moved {
  from = terraform_data.user
  to   = terraform_data.member
}
```

Khi đó plan ghi `# terraform_data.user["an"] has moved to terraform_data.member["an"]` và `Plan: 0 to add, 0 to change, 0 to destroy` (nếu resource được chuyển cũng có thay đổi, mục của nó được đánh dấu `# (moved from …)`). Giữ các khối `moved` cho tới khi mọi state dùng địa chỉ cũ đều đã được apply.

Đưa một resource có sẵn vào Terraform quản lý, và buông một resource ra:

```hcl
# Nhận quản lý một bucket đã tạo bằng tay
import {
  to = aws_s3_bucket.logs
  id = "mycompany-logs"
}

resource "aws_s3_bucket" "logs" {
  bucket = "mycompany-logs"
}

# Thôi quản lý một instance mà không huỷ nó
removed {
  from = aws_instance.legacy

  lifecycle {
    destroy = false
  }
}
```

`terraform plan -generate-config-out=generated.tf` sinh sẵn cấu hình khởi đầu cho các khối `import` chưa có cấu hình (vẫn được đánh dấu thử nghiệm; hãy xem lại và dọn dẹp những gì nó sinh ra). Các lệnh tương đương trên dòng lệnh, `terraform state mv`, `terraform state rm` và `terraform import`, sửa thẳng vào state mà không có plan để review, nên ưu tiên dùng khối. Muốn buộc một resource được tạo lại, dùng `terraform apply -replace='aws_instance.web'`.

## Secret và state

`sensitive = true` ẩn giá trị trong output của plan và log, **nhưng giá trị vẫn nằm trong state dưới dạng văn bản thường**. Các cách giữ secret ra khỏi state hoàn toàn:

```hcl
resource "aws_db_instance" "main" {
  identifier                  = "app-prod"
  engine                      = "postgres"
  engine_version              = "17"
  instance_class              = "db.t4g.medium"
  allocated_storage           = 50
  storage_type                = "gp3"
  username                    = "app_admin"
  manage_master_user_password = true # mật khẩu nằm trong Secrets Manager, không bao giờ vào state
  deletion_protection         = true
  final_snapshot_identifier   = "app-prod-final"

  lifecycle {
    ignore_changes = [engine_version] # bản nâng cấp minor do RDS tự áp không nên hiện thành drift
  }
}
```

- **Để dịch vụ tự giữ secret**: `manage_master_user_password = true` khiến RDS tự sinh mật khẩu và lưu vào Secrets Manager; ứng dụng đọc từ đó.
- **Write-only argument** (Terraform 1.11+): `password_wo` được gửi tới API nhưng không bao giờ lưu vào state hay plan. Kết hợp với một resource `ephemeral` đọc giá trị lúc apply, và tăng `password_wo_version` khi muốn đẩy mật khẩu mới:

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
  password_wo_version = 1 # tăng lên để đẩy mật khẩu mới
  skip_final_snapshot = true
}
```

- Truyền credential cho chính Terraform qua biến môi trường hoặc role (OIDC trong CI), không bao giờ đặt trong file `.tf` hay `.tfvars` được commit.

## Test

`terraform test` chạy plan hoặc apply theo các test case, và `mock_provider` (Terraform 1.7+) giả lập provider, nên không cần tài khoản cloud:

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

Thêm cả kiểm tra tĩnh: `tflint` cho các lỗi đặc thù của provider, và một công cụ quét cấu hình (Trivy, Checkov) cho các thiết lập thiếu an toàn như bucket công khai hay security group mở toang.

## Terraform trong CI

- **Merge request**: `fmt -check`, `validate`, `test`, rồi `plan -out=tfplan`; đăng nội dung plan lên merge request để review.
- **Branch main**: `apply tfplan` từ chính pipeline đó, có bước phê duyệt tay cho production, kèm `resource_group` để các lần apply không bao giờ chồng lên nhau ([chi tiết với GitLab](/vi/knowledge/gitlab-ci-runners/#deploy-và-rollback)).
- **Credential**: OIDC sang một IAM role, tách role cho plan (chỉ đọc) và role cho apply.
- **Phát hiện drift theo lịch**: chạy `terraform plan -detailed-exitcode` hằng đêm (mã thoát 2 nghĩa là có thay đổi đang chờ) và cảnh báo khi production không còn khớp với code.

## Drift, lock và các rắc rối khác

- **Có người sửa trên console.** Plan tiếp theo sẽ muốn hoàn tác thay đổi đó. Quyết định bên nào đúng: đưa thay đổi vào code, hoặc apply để hoàn tác. `terraform apply -refresh-only` nhận giá trị thực tế vào state mà không đổi hạ tầng. Với thuộc tính do thứ khác quản lý (số lượng mong muốn của autoscaler, tag do công cụ khác gắn), dùng `lifecycle { ignore_changes = [...] }`.
- **`Error acquiring the state lock`.** Một lần chạy khác đang giữ lock, hoặc một lần chạy bị crash để lại lock. Kiểm chắc không còn plan hay apply nào đang chạy (kể cả job CI), rồi `terraform force-unlock LOCK_ID` với ID lấy từ thông báo lỗi. Không bao giờ mở khoá khi một lần chạy khác có thể đang ghi.
- **`… already exists`** khi tạo: resource đã tồn tại bên ngoài state. Hãy import nó thay vì xoá đi.
- **Plan muốn thay thế một thứ quan trọng**: tìm thuộc tính có `# forces replacement`. Thường là một giá trị mặc định đã đổi sau khi nâng provider, hoặc một giá trị tính từ thứ vừa thay đổi. Hoàn tác, dùng `ignore_changes`, hoặc lên kế hoạch di chuyển.
- **Nâng cấp provider**: đọc hướng dẫn nâng cấp của provider trước khi lên major version, chạy `terraform init -upgrade`, và chuẩn bị chỉnh lại cấu hình.
- **Debug**: `TF_LOG=DEBUG terraform plan` cho xem các lời gọi API; `terraform state list` và `terraform state show ADDRESS` cho xem Terraform đang tin điều gì.

## Đi xa hơn

- **OpenTofu**: bản fork mã nguồn mở, tương thích với phần lớn cấu hình, có thêm tính năng như mã hoá state phía client.
- **Điều phối**: Terragrunt cho nhiều state nhỏ dùng chung cấu hình; Atlantis hoặc HCP Terraform để plan và apply theo pull request.
- **Policy as code**: OPA/Conftest hoặc Sentinel để chặn các plan mở `0.0.0.0/0` hay tạo storage không mã hoá.
- **Refactor lớn hơn**: `terraform_remote_state` so với truyền output qua parameter store; tách và gộp state.
- **Stacks và component** trên HCP Terraform để deploy cùng một cấu hình tới nhiều môi trường và region.

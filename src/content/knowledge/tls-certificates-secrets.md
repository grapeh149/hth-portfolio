---
title: "TLS certificates and secrets management: how trust works, fixing certificate errors, automation, and keeping secrets safe"
summary: How a client decides to trust a server, what's inside a certificate and its chain, the openssl commands you need, the real error messages behind broken TLS and what each one means, why certificate renewal must be automated now, and how to store, deliver, rotate and recover from leaked secrets.
category: security
tags: [TLS, OpenSSL, Certificates, Secrets, SOPS, ACME]
created: 2026-11-22
---

For anyone who runs HTTPS services or handles credentials. The commands and error messages here come from a test lab: a private root CA, an intermediate CA and a server certificate, served with `openssl s_server` and checked with OpenSSL 3.5.9, curl 8.18 (Fedora 44) and curl 8.14 (Alpine 3.22), re-run on 2026-11-23. The SOPS example was run with SOPS 3.11 and age.

## How a client decides to trust a server

During the TLS handshake the server sends its certificate, plus the intermediate certificates between it and a root. The client then checks four things:

1. **The chain**: each certificate is signed by the next one up, ending at a **root CA the client already trusts** (from the operating system or browser trust store, or a `--cacert` you pass in).
2. **The name**: the host name you connected to must appear in the certificate's **Subject Alternative Name** (SAN). Modern clients ignore the old Common Name field.
3. **The dates**: now must be between `notBefore` and `notAfter`.
4. **The purpose**: the certificate must be allowed for server authentication.

The chain from the lab, top to bottom:

```plaintext
 Root CA           in the client's trust store,
    │ signs        never sent by the server
    ▼
 Intermediate CA   sent by the server; leave it out and curl
    │ signs        fails: unable to get local issuer certificate
    ▼
 app.example.com   sent by the server; checked for the name
                   (SAN), the dates and the purpose
```

Two more details explain many problems:

- **SNI**: the client sends the host name it wants in the handshake, so one IP address can serve many certificates. Without SNI (old clients, `openssl s_client` without `-servername`) you may get the server's default certificate.
- **The server must send the intermediates.** The client only has roots. Configure servers with the "full chain" (server certificate followed by intermediates), and never rely on clients having the intermediate already: browsers often fill in a missing intermediate on their own, while curl, Java, Go and most other clients don't.

## The commands you'll use

```bash
# What does a server actually present? (chain, issuer, verification result)
openssl s_client -connect app.example.com:443 -servername app.example.com -showcerts </dev/null

# Inspect a certificate file
openssl x509 -in app.pem -noout -subject -issuer -dates -ext subjectAltName

# Will it still be valid in 30 days? (exit code 0 = yes, 1 = no)
openssl x509 -in app.pem -noout -checkend $((30 * 86400))

# Verify a chain against a root, with the intermediate supplied
openssl verify -CAfile root.pem -untrusted intermediate.pem app.pem

# Does this private key belong to this certificate? (the two hashes must match)
openssl x509 -noout -pubkey -in app.pem | sha256sum
openssl pkey -pubout -in app.key | sha256sum

# A new key and certificate signing request with SANs
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes \
  -keyout app.key -out app.csr -subj "/CN=app.example.com" \
  -addext "subjectAltName=DNS:app.example.com,DNS:www.app.example.com"
openssl req -in app.csr -noout -text | grep -A1 'Subject Alternative Name'

# Format conversions
openssl pkcs12 -export -inkey app.key -in fullchain.pem -out app.p12   # PEM -> PKCS#12 (asks for a password)
openssl pkcs12 -in app.p12 -noenc -out app-all.pem                     # PKCS#12 -> PEM
openssl x509 -inform der -in app.der -out app.pem                      # DER -> PEM
```

- **PEM** is base64 text between `-----BEGIN …-----` lines, and a file can hold several certificates (a full chain). **DER** is the same thing in binary. **PKCS#12** (`.p12`, `.pfx`) bundles a key and its certificates under a password; Windows and Java tools often want it.
- In the `s_client` output, the lines `0 s:… i:…` and `1 s:… i:…` are the chain the server sent (subject and issuer of each certificate), and `Verify return code: 0 (ok)` is the verdict.

## Certificate errors and what they mean

These are the messages from the lab as curl 8.18 prints them; curl 8.14 and older print `SSL certificate problem: …` instead of `SSL certificate OpenSSL verify result: …`.

| Error | Cause | Fix |
|---|---|---|
| `unable to get local issuer certificate (20)` | The server sends only its own certificate without the intermediate, **or** the chain ends in a root the client doesn't trust (a private CA) | Serve the full chain. For a private CA, add its root to the client's trust store or pass `--cacert` |
| `no alternative certificate subject name matches target hostname 'api.example.com'` | The certificate's SANs don't include the name you used | Use the right name, or issue a certificate that includes it. Check for an IP address used instead of a name, and for a load balancer presenting a default certificate (SNI) |
| `certificate has expired (10)` | `notAfter` has passed, or the client's clock is wrong | Renew, and automate it (below). Check the clock (`timedatectl`) on the machine that complains |
| `self-signed certificate` / `self-signed certificate in certificate chain` | The chain ends in a certificate nobody trusts, often a corporate TLS inspection proxy | Trust that root explicitly; don't turn verification off |
| `openssl verify`: `error 20 at 0 depth lookup: unable to get local issuer certificate` | Same as the first row, from the command line | Add `-untrusted intermediate.pem` and the right `-CAfile` |
| A server that refuses to start: nginx `key values mismatch`, `openssl s_server`: `error setting private key` | The private key doesn't belong to the certificate | Compare the public key hashes as shown above |

Never "fix" these with `curl -k`, `verify=False` or `InsecureSkipVerify` outside a throwaway test. It turns off the only thing that stops a man-in-the-middle.

## Automating certificates

Certificate lifetimes are getting shorter, and manual renewal stops being an option:

- The CA/Browser Forum has adopted a schedule that cuts the maximum lifetime of publicly trusted TLS certificates from 398 days to **47 days**, in steps from March 2026 to March 2029.
- Let's Encrypt's published schedule: its default certificates are 90 days today, go to 64 days on February 10, 2027 and to 45 days on February 16, 2028; the opt-in `tlsserver` profile switched to 45 days on May 13, 2026.
- Let's Encrypt stopped sending expiration reminder emails on June 4, 2025. Nobody will warn you unless your own monitoring does.

**ACME** is the protocol that automates issuance and renewal. The CA checks that you control the name with a challenge:

| Challenge | How you prove control | Good for |
|---|---|---|
| HTTP-01 | Serve a token at `http://<name>/.well-known/acme-challenge/…` on port 80 | Public web servers |
| DNS-01 | Create a TXT record `_acme-challenge.<name>` through your DNS provider's API | Wildcards, servers not reachable from the internet, many servers behind a load balancer |
| TLS-ALPN-01 | Answer a special TLS handshake on port 443 | Setups where only 443 is open |

- **Clients**: certbot or lego on a single server, Caddy and Traefik (built in), **cert-manager** on Kubernetes (`Certificate` and `ClusterIssuer` resources).
- **On AWS**, ACM issues free public certificates for load balancers and CloudFront and renews them automatically when validated through DNS. Certificates for CloudFront must be requested in `us-east-1`.
- **Renew at about two-thirds of the lifetime**, reload the server after renewal (a renewed file the server never reloads still expires), and test the whole path with the CA's staging environment.
- **Monitor expiry from the outside.** With Prometheus' blackbox_exporter, alert when `probe_ssl_earliest_cert_expiry - time() < 14 * 86400` ([alerting setup](/knowledge/prometheus-grafana-loki/#alert-rules-tested-before-they-page-anyone)). This catches certificates that renewed but were never reloaded, and certificates nobody knew existed.

## Server settings worth getting right

- **Protocols**: TLS 1.2 and 1.3 only. TLS 1.0 and 1.1 are deprecated and disabled in current clients.
- **Ciphers**: use the "intermediate" profile of the Mozilla SSL Configuration Generator (ssl-config.mozilla.org) for your server and version, instead of hand-picking ciphers.
- **Full chain** in the server config, as above.
- **HSTS** (`Strict-Transport-Security`) tells browsers to use HTTPS only. Start with a short `max-age`, and add `includeSubDomains` only when every subdomain really serves HTTPS.
- The nginx side of all this is in [Nginx as a reverse proxy](/knowledge/nginx-reverse-proxy/).

**Mutual TLS (mTLS)** adds the other direction: the client also presents a certificate, and the server verifies it against a CA it trusts. It's used between services (often through a service mesh) and for machine clients. The same commands and errors apply, from the server's side.

## Secrets management

### Rules that prevent most incidents

- **Never in git, images, logs or command lines.** Command-line arguments are visible to every user on the machine (`ps`) and end up in shell history and CI logs. Pass secrets through files or environment variables injected at runtime.
- **One identity per workload, least privilege.** Each service gets its own role and can read only its own secrets.
- **Short-lived beats long-lived.** OIDC instead of stored cloud keys in CI, IAM roles instead of access keys, database credentials issued per session where possible.
- **Plan for rotation from the start.** A secret that can't be changed without an outage won't be changed after a leak either.
- **Audit access.** Know who read which secret and when (CloudTrail for AWS Secrets Manager and Parameter Store).

### Where to keep them

| Option | Strengths | Watch out for |
|---|---|---|
| AWS Secrets Manager | Rotation (built in for RDS), resource policies, cross-account access, versioning | $0.40 per secret per month plus API calls; cache reads in the application |
| SSM Parameter Store (`SecureString`) | Standard parameters cost nothing extra; KMS encryption; good for config plus a few secrets | No built-in rotation; throughput limits on standard parameters |
| HashiCorp Vault / OpenBao | Dynamic secrets (a fresh database user per lease), PKI, many backends | A critical service you have to run and unseal yourself |
| SOPS (with age or KMS) | Encrypted values in git, reviewed like code, diffs stay readable | Key management for decryption; everyone with the key can read everything |
| Kubernetes Secret | Native to pods | Only base64; needs encryption at rest, RBAC, and an external source of truth ([details](/knowledge/kubernetes-essentials/#configmaps-and-secrets)) |

### Encrypted config in git with SOPS

SOPS encrypts only the values, so keys and structure stay readable in reviews:

```yaml
# .sops.yaml at the repository root
creation_rules:
  - path_regex: \.enc\.yaml$
    encrypted_regex: ^(password|token|key)$
    age: age1fg6edql426nhwqt7gaevdaw376504fmdh49szatzmj52pdtpk35ssgyex3
```

```bash
age-keygen -o ~/.config/sops/age/keys.txt   # private key stays here, never in git
sops encrypt --in-place app.enc.yaml        # only matching keys are encrypted
sops edit app.enc.yaml                       # decrypts into your editor, re-encrypts on save
sops decrypt app.enc.yaml                    # in CI, with the key provided as a protected file variable
```

The committed file then looks like this, with only the password encrypted:

```yaml
database:
    host: db.internal
    user: app
    password: ENC[AES256_GCM,data:6yFxeEHWd1VorqR/wmDbQ+4wHrQ=,iv:…,tag:…,type:str]
log_level: info
sops:
    # recipients and metadata
```

With AWS, a KMS key can replace age, so decryption is controlled by IAM instead of by who holds a key file. On Kubernetes, External Secrets Operator syncs values from Secrets Manager or Vault into Kubernetes Secrets, so nothing secret lives in the manifests at all.

### Reading secrets at runtime

- Applications read secrets through the SDK at startup, cache them, and refresh on rotation or on authentication failure. Don't call the secrets API on every request.
- For quick checks from a shell, print only what you need and not to shared logs, for example `aws secretsmanager get-secret-value --secret-id prod/app/db --query SecretString --output text | jq -r .username`.
- In CI, use protected and masked variables or OIDC ([details](/knowledge/gitlab-ci-runners/#variables-and-secrets)); mark file-type variables for anything a tool expects as a file.

## When a secret leaks

Assume it's compromised the moment it was pushed, pasted or logged, even if the repository is private or the commit was quickly reverted.

1. **Rotate or revoke it first.** Create a new value, deploy it, then disable the old one. For an AWS access key: deactivate it, create a new one or switch to a role, then delete the old key.
2. **Check whether it was used.** CloudTrail for AWS keys, database logs, the provider's audit log for API tokens.
3. **Then clean up**: remove it from the code and from history (`git filter-repo`), and ask the hosting platform to purge caches if needed. Rewriting history does **not** undo the leak; clones and forks already have it, which is why rotation comes first.
4. **Prevent the next one**: a secret scanner in pre-commit and CI (gitleaks, GitLab secret detection with push protection), and a check of how the secret got there in the first place.

## Going further

- **Running a private CA**: step-ca or Vault PKI for internal services, with short-lived certificates issued automatically.
- **Certificate Transparency**: every public certificate is logged publicly; monitoring the logs (crt.sh, CT monitors) shows certificates issued for your domains, including ones you didn't request. A `CAA` DNS record limits which CAs may issue for you.
- **Service meshes** (Istio, Linkerd, Cilium) give mTLS between all services without changing the applications.
- **Workload identity**: SPIFFE/SPIRE, EKS Pod Identity and similar systems replace static secrets with identities issued to running workloads.
- **Post-quantum TLS**: hybrid key exchange (X25519 with ML-KEM) is already negotiated by current browsers, OpenSSL 3.5 and curl, as the `X25519MLKEM768` group in a curl `-v` output shows.

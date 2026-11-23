---
title: "Kubernetes essentials: the objects you use every day, and how to debug a pod that won't run"
summary: How Kubernetes works, a complete Deployment with probes, resources and security settings, Services and Ingress, ConfigMaps and Secrets, requests and limits, rollouts and rollbacks, a status-by-status guide to broken pods with the real error messages, NetworkPolicy, Helm 4, and what's specific to EKS.
category: containers
tags: [Kubernetes, kubectl, Helm, EKS, Troubleshooting]
created: 2026-11-22
---

For people who deploy and run applications on Kubernetes. If Pods, Deployments and Services are new to you, start with [Kubernetes basics](/knowledge/kubernetes-basics/), which explains the architecture (API server, etcd, scheduler, controllers, kubelet) that this note builds on; the container side is in [Docker in practice](/knowledge/docker-essentials/). Everything here was run on Kubernetes 1.37 (k3s in Docker) with Helm 4.3, last re-checked on 2026-11-23; the error messages are copied from that cluster.

## The objects you'll use most

Because controllers keep reconciling, you don't fix things by hand on a node or in a Pod: change the manifest; anything you change directly gets overwritten or lost when the Pod is replaced.

| Object | What it's for |
|---|---|
| Pod | One or more containers that share an IP and volumes. Disposable: never create bare Pods for an application |
| Deployment | Keeps N identical Pods running and replaces them gradually on updates (stateless apps) |
| StatefulSet | Pods with stable names and their own persistent volume each (databases, queues) |
| DaemonSet | One Pod on every node (log shippers, node_exporter, CNI agents) |
| Job / CronJob | Run to completion, once or on a schedule |
| Service | A stable virtual IP and DNS name in front of a changing set of Pods |
| Ingress / Gateway | HTTP routing from outside the cluster to Services |
| ConfigMap / Secret | Configuration and credentials, as environment variables or files |
| PersistentVolumeClaim | A request for storage that survives Pod restarts |
| Namespace | A scope for names, permissions (RBAC), quotas and network policies |

## A complete Deployment

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: web-config
data:
  LOG_LEVEL: info
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
  labels:
    app: web
spec:
  replicas: 2
  selector:
    matchLabels:
      app: web
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxSurge: 1
      maxUnavailable: 0 # never go below 2 ready pods during a rollout
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: nginxinc/nginx-unprivileged:1.31-alpine # listens on 8080 as a non-root user
          ports:
            - name: http
              containerPort: 8080
          envFrom:
            - configMapRef:
                name: web-config
          env:
            - name: DB_PASSWORD
              valueFrom:
                secretKeyRef:
                  name: web-secrets
                  key: db-password
          resources:
            requests:
              cpu: 100m
              memory: 128Mi
            limits:
              memory: 128Mi
          readinessProbe:
            httpGet:
              path: /
              port: http
            periodSeconds: 5
          livenessProbe:
            httpGet:
              path: /
              port: http
            periodSeconds: 10
            failureThreshold: 3
          securityContext:
            runAsNonRoot: true
            allowPrivilegeEscalation: false
            readOnlyRootFilesystem: true
            capabilities:
              drop: ["ALL"]
          volumeMounts:
            - name: tmp
              mountPath: /tmp # nginx needs somewhere writable
      volumes:
        - name: tmp
          emptyDir: {}
---
apiVersion: v1
kind: Service
metadata:
  name: web
spec:
  selector:
    app: web
  ports:
    - name: http
      port: 80
      targetPort: http
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: web
spec:
  ingressClassName: traefik # the ingress controller that should handle this
  rules:
    - host: web.example.com
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: web
                port:
                  name: http
```

How a request reaches the Pods once all four objects exist:

```plaintext
 client ─► https://web.example.com
              │
              ▼
 Ingress controller (Traefik)
              │   Ingress web: host → Service web
              ▼
 Service web: ClusterIP :80 → targetPort http (8080)
              │
      ┌───────┴──────┬──────────────┐
      ▼              ▼              ▼
   Pod web        Pod web        Pod web
   ready          ready          not ready: skipped
```

- **Labels connect everything.** The Deployment's `selector` must match the Pod template's labels, and the Service's `selector` decides which Pods receive traffic. A typo there doesn't produce an error, only a Service with no endpoints.
- **Name your ports** (`http`) and point `targetPort` and probes at the name, so changing the container port happens in one place.
- **`maxUnavailable: 0`** means a rollout only removes an old Pod after a new one is ready. When a new image is broken, the old Pods keep serving and the rollout simply stops.
- **The `securityContext`** above is what most policies (Pod Security Standards "restricted", Kyverno, Gatekeeper) require: no root, no privilege escalation, a read-only root filesystem, no Linux capabilities. Images that need to write somewhere get an `emptyDir`.
- **Ingress needs a controller** to do anything, and `ingressClassName` picks which one. Note that the community **Ingress-NGINX controller was retired in March 2026**: no more releases or security fixes. The Ingress API itself still works with other controllers (Traefik, HAProxy, Envoy-based ones, the AWS Load Balancer Controller), and **Gateway API** is its successor for new setups.

Validate before applying, and look at what would change:

```bash
kubectl apply --dry-run=server -f web.yaml   # the API server validates it, nothing is saved
kubectl diff -f web.yaml                     # what would change in the running objects
kubectl apply -f web.yaml
kubectl rollout status deployment/web
```

## ConfigMaps and Secrets

- A **Secret is only base64-encoded**, not encrypted: anyone who can `get` it can read it. Limit access with RBAC, enable encryption at rest for etcd (on EKS, envelope encryption with KMS), and keep real secret values out of git: External Secrets Operator (reading from AWS Secrets Manager or Vault), Sealed Secrets, or SOPS.
- Create Secrets from files, so values don't end up in your shell history: `kubectl create secret generic web-secrets --from-file=db-password=./db-password.txt`.
- **Environment variables are read once, at container start.** Changing a ConfigMap or Secret doesn't change running Pods; run `kubectl rollout restart deployment/web`. Values mounted as files (without `subPath`) are updated in place after a short delay, but only if the application rereads them.
- A Pod that references a missing Secret or ConfigMap doesn't start (`CreateContainerConfigError`, below). It recovers by itself once the object exists.

## Requests, limits and QoS

- **Requests** are what the scheduler reserves on a node. A Pod whose requests fit on no node stays `Pending`. Requests are also what CPU shares and the Horizontal Pod Autoscaler's percentages are based on.
- **Limits** are enforced at runtime, differently for each resource. Above its **CPU limit**, a container is **throttled** (it runs slower, nothing is killed). Above its **memory limit**, it is **killed** (`OOMKilled`, exit code 137) and restarted.
- **Practical defaults**: always set CPU and memory requests; set the memory limit equal to the memory request, so a Pod can't grow into memory the node doesn't have; leave out the CPU limit unless you need hard isolation, because throttling causes latency spikes that are hard to trace.
- **QoS classes** decide who is evicted first when a node runs short of memory: `BestEffort` (no requests or limits) first, then `Burstable`, and `Guaranteed` (requests equal to limits for every resource) last.

## Probes

| Probe | Question it answers | When it fails |
|---|---|---|
| `readinessProbe` | Can this Pod take traffic right now? | Removed from the Service endpoints; not restarted |
| `livenessProbe` | Is the process stuck beyond recovery? | The container is restarted |
| `startupProbe` | Has the slow-starting app finished starting? | Liveness and readiness wait until it succeeds |

- **Never check dependencies in a liveness probe.** If the database goes down and every Pod's liveness probe checks the database, Kubernetes restarts all of them in a loop, which turns a database problem into a full outage. Liveness should check only the process itself.
- Readiness may check what the Pod needs to serve requests, so traffic stops going to Pods that can't handle it.
- For apps that take a long time to start, use a `startupProbe` instead of a huge `initialDelaySeconds` on the liveness probe.

## Rollouts and rollbacks

```bash
kubectl set image deployment/web web=registry.example.com/web:1.4.3   # or change the manifest and apply
kubectl rollout status deployment/web
kubectl rollout history deployment/web
kubectl rollout undo deployment/web          # back to the previous revision
kubectl rollout restart deployment/web       # new Pods with the same spec (after a Secret change)
```

When a rollout to a broken image was tested with the Deployment above, the new Pod sat in `ImagePullBackOff` while both old Pods kept running, so nothing went down. `kubectl rollout undo` fixed it, with a warning worth knowing: `Warning: resource deployments/web was previously managed with 'kubectl apply'. Rolling back will not update the kubectl.kubernetes.io/last-applied-configuration annotation, which may cause unexpected behavior on future 'kubectl apply' operations.` If your manifests live in git (and with GitOps they must), roll back by reverting the commit and applying it again.

## When a pod won't run

Start with three commands; together they explain most failures:

```bash
kubectl get pods                                  # STATUS and RESTARTS
kubectl describe pod <pod>                        # the Events section at the bottom
kubectl logs <pod> --previous                     # output of the container before its last restart
kubectl get events --sort-by=.lastTimestamp       # everything recent in the namespace
```

Where along the way a Pod can get stuck, and the status you'll see:

```plaintext
 kubectl apply
      │
      ▼
 1. Scheduled on     ── no ─► Pending
    a node?                   (Insufficient cpu, taints,
      │ yes                    volume in another AZ)
      ▼
 2. Image pulled,    ── no ─► ImagePullBackOff,
    config found?             ErrImagePull,
      │ yes                   CreateContainerConfigError
      ▼
 3. Process keeps    ── no ─► CrashLoopBackOff,
    running?                  OOMKilled
      │ yes
      ▼
 4. Readiness probe  ── no ─► Running but 0/1 READY:
    passes?                   gets no traffic
      │ yes
      ▼
 1/1 READY: in the Service's endpoints
```

Status by status, with the messages Kubernetes actually prints:

- **`Pending`**: the scheduler can't place the Pod. Events show why, for example `0/1 nodes are available: 1 Insufficient cpu. preemption: 0/1 nodes are available: 1 Preemption is not helpful for scheduling.` Requests are too big for any node, a `nodeSelector` or taint excludes all nodes, or a volume can't be attached where there's room (on EKS, an EBS volume is tied to one AZ and gives `volume node affinity conflict`).
- **`ImagePullBackOff` / `ErrImagePull`**: `Failed to pull image "nginx:does-not-exist": rpc error: code = NotFound desc = failed to pull and unpack image …` (STATUS shows `ErrImagePull` first, then `ImagePullBackOff` while the retry delay grows). A wrong name or tag, a private registry without `imagePullSecrets`, a registry the node can't reach, or Docker Hub rate limits.
- **`CreateContainerConfigError`**: the container can't even be configured; `kubectl get pod … -o yaml` shows `secret "web-secrets" not found`. A referenced Secret, ConfigMap or key is missing.
- **`CrashLoopBackOff`**: the container starts and exits again; STATUS alternates between `Error` (or `Completed`) and `CrashLoopBackOff` as the restart delay grows. The reason is almost always in the logs: `kubectl logs <pod> --previous`. Typical causes are missing configuration, a dependency that isn't reachable at startup, or a command that finishes instead of running in the foreground.
- **`OOMKilled`**: the container went over its memory limit; `lastState` shows `OOMKilled` with exit code 137. Raise the limit if the usage is legitimate, or find the leak.
- **`Running` but `0/1` READY**: the readiness probe fails, for example `Readiness probe failed: HTTP probe failed with statuscode: 404` (wrong path) or `connect: connection refused` (wrong port, or the app is still starting). The Pod gets no traffic until it passes.
- **Stuck in `Terminating`**: usually a finalizer waiting for something (often a volume), or a node that's gone. Find out why before reaching for `--force`.

For a Service that doesn't answer, check that it has endpoints:

```bash
kubectl describe svc web                                    # "Endpoints:" must list Pod IPs
kubectl get endpointslices -l kubernetes.io/service-name=web
kubectl get pods -l app=web --show-labels                   # do the Pod labels match the selector?
kubectl port-forward svc/web 8080:80                        # test the Service from your machine
```

Empty endpoints mean the selector matches no Pods, or the matching Pods aren't ready.

To look inside a running Pod, especially one built from a minimal image without a shell, attach an **ephemeral debug container** that shares its process and network namespace:

```bash
kubectl debug -it <pod> --image=busybox:1.37 --target=web --profile=general -- sh
# inside: wget -qO- http://127.0.0.1:8080, nslookup web.default.svc.cluster.local, ps
```

Inside the cluster, Services resolve as `<service>.<namespace>.svc.cluster.local`, or just `<service>` from the same namespace.

## NetworkPolicy

By default, every Pod can reach every other Pod in the cluster. NetworkPolicies restrict that, if your CNI enforces them (Calico, Cilium, the AWS VPC CNI with network policies turned on, and k3s's built-in controller do; plain Flannel doesn't):

```yaml
# Deny all incoming traffic to pods in this namespace...
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: default-deny-ingress
spec:
  podSelector: {}
  policyTypes: [Ingress]
---
# ...then allow only what's needed: the ingress controller to reach web on 8080
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: web-from-ingress
spec:
  podSelector:
    matchLabels:
      app: web
  policyTypes: [Ingress]
  ingress:
    - from:
        - namespaceSelector:
            matchLabels:
              kubernetes.io/metadata.name: kube-system # where the ingress controller runs
      ports:
        - port: 8080
```

In the test cluster, a Pod in another namespace could reach `web` before the policies and was blocked after them, while traffic through the ingress controller still arrived. If you also restrict `Egress`, allow DNS (UDP and TCP 53 to the cluster DNS), or nothing resolves.

## kubectl you'll use every day

```bash
kubectl config get-contexts                       # which clusters you can talk to
kubectl config use-context prod                   # switch cluster (check twice)
kubectl config set-context --current --namespace=shop
kubectl get deploy web -o yaml                    # the full object, including status
kubectl explain deployment.spec.strategy          # built-in documentation for any field
kubectl top pods                                  # CPU and memory (needs metrics-server)
kubectl auth can-i delete pods --as=system:serviceaccount:shop:web   # test RBAC
```

Put the current context and namespace in your shell prompt, or use `kubectx` and `kubens`. Running a command against the wrong cluster is one of the easiest serious mistakes to make.

## Helm

Helm packages a set of manifests as a **chart** with configurable **values**; each installation is a **release** with numbered revisions.

```bash
helm lint ./mychart
helm template myapp ./mychart -f values-prod.yaml          # render locally, review the YAML
helm upgrade --install myapp ./mychart -n shop --create-namespace \
  -f values-prod.yaml --wait --timeout 5m --rollback-on-failure
helm history myapp -n shop
helm rollback myapp 3 -n shop                              # back to revision 3
helm get values myapp -n shop --all                        # what is actually deployed
helm uninstall myapp -n shop
```

**Helm 4** (current since late 2025) renamed some flags you'll find in older docs and scripts: `--atomic` is now `--rollback-on-failure`, `--force` is now `--force-replace`, and `--wait` takes a strategy (`--wait` alone means `watcher`). Keep values files in git, one per environment, and review `helm template` output (or `helm diff`, a plugin) before upgrading production.

## EKS specifics

- **Pod IPs come from the VPC.** The AWS VPC CNI gives every Pod a real VPC address, so subnets for EKS nodes need room for all the Pods, not just the nodes (see [Designing a VPC](/knowledge/vpc-design/)).
- **AWS permissions for Pods**: use EKS Pod Identity or IAM Roles for Service Accounts (IRSA), so each workload gets its own role. Never rely on the node's instance role for application access.
- **Load balancers**: the AWS Load Balancer Controller creates an ALB for Ingress resources and an NLB for `Service` objects of type `LoadBalancer`.
- **EBS volumes belong to one AZ.** A StatefulSet Pod whose volume is in `ap-southeast-1a` can only run on nodes in that AZ; keep node groups in every AZ you use, or use EFS for storage shared across AZs.
- **Upgrades**: the control plane moves one minor version at a time, and each Kubernetes version gets about 14 months of standard support on EKS. Check deprecated APIs before every upgrade.

## Going further

- **Scaling**: Horizontal Pod Autoscaler (on CPU, memory or custom metrics), KEDA (on queue length and events), Cluster Autoscaler or Karpenter for nodes.
- **Availability**: PodDisruptionBudgets so node drains and upgrades never take down too many Pods at once; topology spread constraints to spread replicas across AZs.
- **GitOps**: Argo CD or Flux, so the cluster follows what's in git and manual changes are reverted.
- **Policy and security**: Pod Security Admission, Kyverno or Gatekeeper, image signature verification.
- **Native sidecar containers** (init containers with `restartPolicy: Always`) for proxies and log shippers that must start before and stop after the app. For a structured path, the CKA exam is hands-on and closely matches day-to-day troubleshooting.

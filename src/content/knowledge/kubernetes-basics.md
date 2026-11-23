---
title: "Kubernetes basics: what it is, how the pieces fit together, and your first Deployment and Service"
summary: The foundation to read before Kubernetes essentials. What problem Kubernetes solves, its architecture drawn out with an everyday analogy, what each component does and what breaks when it fails, one kubectl apply followed through the whole cluster, and a hands-on walk from a Pod to a Deployment and a Service, with real output.
category: containers
tags: [Kubernetes, kubectl, Containers, Beginner]
created: 2026-11-23
---

Everything below was run on a Kubernetes 1.37 cluster (k3s in Docker); the outputs are copied from it. It assumes you know what a container is ([Docker in practice](/knowledge/docker-essentials/)). When you've worked through it, continue with [Kubernetes essentials](/knowledge/kubernetes-essentials/): probes, resources, debugging broken pods, NetworkPolicy, Helm and EKS.

## The problem Kubernetes solves

With Docker on one server, you decide where each container runs, you restart it when it dies, and you tell other services its address. That stops scaling once you have many servers and many services:

- **Where should this container run?** On a server with enough free CPU and memory.
- **What if it crashes, or the whole server dies?** Start it again somewhere else, automatically.
- **How do other services find it** when its IP changes every time it moves?
- **How do I run five copies, or update all of them without downtime?**

Kubernetes answers all four. You describe what you want ("three copies of this image, reachable under the name `web`"), and the cluster keeps it true across many machines.

If you know Docker and Compose, most ideas map directly:

| Docker / Compose | Kubernetes |
|---|---|
| `docker run` one container | A **Pod** (one or more containers that share an IP) |
| A Compose service with `replicas: 3` and `restart: always` | A **Deployment** (keeps N Pods running) |
| The service name that other containers use | A **Service** (a stable name and IP in front of the Pods) |
| `-p 8080:80` | `kubectl port-forward`, a NodePort or LoadBalancer Service, or an Ingress |
| `-e`, `env_file` | `env`, **ConfigMap** and **Secret** |
| A named volume | A **PersistentVolumeClaim** |
| One Docker host | A **cluster** of many **nodes** |

## The idea behind everything: desired state

Kubernetes works like a thermostat. You set the temperature you want; the thermostat keeps comparing it with the room and turns the heating on or off until they match. It never runs "a command to heat the room"; it keeps checking.

In Kubernetes you write the **desired state** (a YAML manifest) and submit it. **Controllers** keep comparing it with the **actual state** and act to close any gap. That's why deleting a Pod that belongs to a Deployment doesn't stick: the Deployment wants three, sees two, and creates one. You'll see exactly that in the hands-on part below.

## Architecture at a glance

```plaintext
 you ──► kubectl apply -f deployment.yaml
                 │  HTTPS request
                 ▼
┌────────────────────── CONTROL PLANE ──────────────────────┐
│                                                           │
│  ┌────────────────┐            ┌───────────────────────┐  │
│  │ kube-apiserver │◄──────────►│ etcd                  │  │
│  │ the front door │            │ the cluster's memory: │  │
│  │ for everything │            │ desired + actual state│  │
│  └───▲─────────▲──┘            └───────────────────────┘  │
│      │         │                                          │
│  ┌───┴──────┐ ┌┴──────────────────────┐                   │
│  │scheduler │ │ controller-manager    │                   │
│  │picks the │ │ control loops: make   │                   │
│  │node      │ │ actual match desired  │                   │
│  └──────────┘ └───────────────────────┘                   │
└─────────────────────────────▲─────────────────────────────┘
                              │ every kubelet watches the API
                              │ server and reports back
               ┌──────────────┴──────────────┐
┌──────────── NODE 1 ─────────┐ ┌──────────── NODE 2 ─────────┐
│ kubelet: runs what's        │ │ kubelet                     │
│ assigned to this node       │ │                             │
│  └► container runtime       │ │  └► container runtime       │
│     ┌─────┐ ┌─────┐         │ │     ┌─────┐                 │
│     │ pod │ │ pod │         │ │     │ pod │                 │
│     └─────┘ └─────┘         │ │     └─────┘                 │
│ kube-proxy · CNI plugin     │ │ kube-proxy · CNI plugin     │
└─────────────────────────────┘ └─────────────────────────────┘
```

Two things to notice in the drawing. **Everything goes through the API server**: you, the scheduler, the controllers and every kubelet only ever talk to it, never to each other. And **the control plane decides, the nodes do**: the control plane never starts a container itself; it writes down what should happen, and the kubelet on the chosen node makes it happen.

### The same thing as a restaurant

| Component | Its job | In a restaurant |
|---|---|---|
| **kube-apiserver** | The single entry point. Checks who you are and whether you're allowed, validates the request, stores it in etcd | The order counter: every order goes through it, and nothing is cooked that wasn't ordered there |
| **etcd** | A replicated key-value database holding the whole cluster state | The order book: the one written record of what was ordered and what has been served |
| **kube-scheduler** | Picks a node for each new Pod, based on free resources and constraints | The head waiter, assigning each order to a cooking station that has room |
| **kube-controller-manager** | Runs the control loops (Deployments, ReplicaSets, Nodes, Jobs…) that make the actual state match the desired one | The kitchen manager walking around, comparing the order book with the pass: a dish was dropped, so it's ordered again |
| **cloud-controller-manager** | Talks to the cloud provider: load balancers, volumes, nodes | The supplier contact who orders furniture and ingredients from outside |
| **kubelet** (each node) | Watches for Pods assigned to its node, starts their containers, runs probes, reports status | The cook at a station, cooking what was assigned there and calling out when it's done |
| **Container runtime** (containerd) | Actually pulls images and runs containers | The stove |
| **kube-proxy** and the **CNI plugin** | Give every Pod an IP and route traffic for Services to the right Pods | The runners who know which station has the dish and bring it to the right table |
| **CoreDNS** (an add-on) | Turns Service names like `web` into IP addresses | The board listing which table is where |

### What you see when a component fails

| If this fails | What keeps working | What you notice |
|---|---|---|
| API server | Running Pods keep running and serving | `kubectl` can't connect; nothing can be created, changed or scaled |
| etcd (or loses quorum) | Running Pods, for a while | API errors. Losing etcd's data means losing the cluster's state, so self-managed clusters back it up |
| Scheduler | Existing Pods | New Pods stay `Pending` with no scheduling event |
| Controller manager | Existing Pods | Deleted Pods aren't replaced; Deployments don't progress |
| kubelet on one node | Pods on other nodes | The node turns `NotReady`; its Pods are moved elsewhere after 5 minutes (every Pod gets a default toleration of 300 seconds for `not-ready` and `unreachable` nodes) |
| CNI or kube-proxy | Containers keep running | Pods can't reach each other or Services |
| CoreDNS | Connections by IP | Names like `web` stop resolving |

**Where the control plane lives** depends on how the cluster was built. With kubeadm, its components run as Pods in the `kube-system` namespace. k3s packs them into a single `k3s server` process (and, on a single server, keeps state in SQLite behind an etcd-compatible layer), which is why this test cluster's API server reports `[+]etcd ok` while `kube-system` only shows add-ons:

```text
$ kubectl get pods -n kube-system
coredns-577d995dff-lk97b                  Running
local-path-provisioner-56c6584955-ws8cr   Running
metrics-server-778c4649b4-6tdlt           Running
traefik-68df944ff7-pwmnz                  Running
```

On managed services like EKS, the provider runs the control plane and you only see your nodes.

## Following one `kubectl apply` through the cluster

What happens when you create a Deployment, as recorded in the cluster's events (`kubectl get events --sort-by=.lastTimestamp`):

1. **kubectl** sends the manifest to the **API server**, which authenticates you, validates the object and stores it in **etcd**.
2. The **Deployment controller** notices a new Deployment and creates a ReplicaSet for it:
   `ScalingReplicaSet  deployment/events-demo  Scaled up replica set events-demo-5544745945 from 0 to 1`
3. The **ReplicaSet controller** sees it needs one Pod and creates it, with no node assigned yet:
   `SuccessfulCreate  replicaset/events-demo-5544745945  Created pod: events-demo-5544745945-2rf9c`
4. The **scheduler** sees a Pod without a node, picks one and writes that down:
   `Scheduled  pod/events-demo-…-2rf9c  Successfully assigned default/events-demo-…-2rf9c to bdbed47704e5`
5. The **kubelet** on that node sees a Pod assigned to it, has the **container runtime** pull the image and start the container:
   `Pulled … Container image "nginx:1.30" already present on machine` → `Created` → `Started`
6. The kubelet reports the Pod as running, the **endpoints** of any matching Service are updated, and traffic can reach it.

No component told another one what to do. Each one watched the API server for objects in a state it's responsible for, and acted. That's the whole architecture in one sentence.

## A cluster to practice on

You need `kubectl` and a small cluster on your machine. Any of these work:

- **kind** (Kubernetes in Docker): `kind create cluster --name lab`, then `kubectl cluster-info --context kind-lab`; remove it with `kind delete cluster --name lab`.
- **k3d** (k3s in Docker) or **minikube**.
- **k3s in Docker**, used for this note: `docker run -d --name k3s --privileged --tmpfs /run --tmpfs /var/run rancher/k3s:v1.37.2-k3s1 server`, then run `kubectl` inside it with `docker exec k3s kubectl get nodes`.

```text
$ kubectl get nodes
NAME           STATUS   ROLES           AGE   VERSION
bdbed47704e5   Ready    control-plane   3s    v1.37.2+k3s1
```

## Anatomy of a manifest

Every Kubernetes object has the same four parts:

```yaml
apiVersion: v1          # which API group and version defines this kind
kind: Pod               # what type of object
metadata:               # identity: name, namespace, labels
  name: hello
  labels:
    app: hello
spec:                   # the desired state: what you want
  containers:
    - name: web
      image: nginx:1.30
      ports:
        - containerPort: 80
# status:               # the actual state: filled in by the cluster, never by you
```

- **Labels** are key-value tags (`app: hello`). **Selectors** find objects by label; this is how a Deployment knows which Pods are its own and how a Service knows where to send traffic.
- **Namespaces** group objects (`default`, `kube-system`, your own `staging`…). Names only need to be unique inside a namespace.
- `kubectl explain deployment.spec` documents every field without leaving the terminal.
- Don't write manifests from scratch; let kubectl generate a skeleton:

```text
$ kubectl create deployment api --image=nginx:1.30 --replicas=2 --dry-run=client -o yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  labels:
    app: api
  name: api
spec:
  replicas: 2
  selector:
    matchLabels:
      app: api
  template:
    metadata:
      labels:
        app: api
    spec:
      containers:
      - image: nginx:1.30
        name: nginx
```

## Hands-on: from a Pod to a Deployment and a Service

### 1. A bare Pod

```bash
kubectl apply -f pod.yaml        # the manifest above
kubectl get pod hello -o wide
kubectl describe pod hello       # the Events section shows each step
kubectl delete pod hello
```

```text
Normal  Scheduled  default-scheduler  Successfully assigned default/hello to bdbed47704e5
Normal  Pulling    kubelet            spec.containers{web}: Pulling image "nginx:1.30"
Normal  Pulled     kubelet            spec.containers{web}: Successfully pulled image "nginx:1.30" in 24.26s
Normal  Created    kubelet            spec.containers{web}: Container created
Normal  Started    kubelet            spec.containers{web}: Container started
```

After `kubectl delete pod hello`, `kubectl get pods` answers `No resources found in default namespace.` Nothing brings it back, because nothing manages a bare Pod. That's why you almost never create Pods directly.

### 2. A Deployment, and self-healing

```yaml
# deployment.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 2
  selector:
    matchLabels:
      app: web          # "my Pods are the ones labelled app=web"
  template:             # the Pod to create, copied for every replica
    metadata:
      labels:
        app: web        # must match the selector above
    spec:
      containers:
        - name: web
          image: nginx:1.30
          ports:
            - containerPort: 80
```

```text
$ kubectl apply -f deployment.yaml
$ kubectl get replicasets,pods
replicaset.apps/web-84db55964f   2   2   2   1s
pod/web-84db55964f-cr8mx         1/1     Running   0          1s
pod/web-84db55964f-sxmf7         1/1     Running   0          1s

$ kubectl delete pod web-84db55964f-cr8mx
$ kubectl get pods
web-84db55964f-bwmjs   1/1     Running   0          6s     <- a new Pod replaced the deleted one
web-84db55964f-sxmf7   1/1     Running   0          7s
```

The chain is **Deployment → ReplicaSet → Pods**: the Deployment manages ReplicaSets (one per version of your Pod template), and the ReplicaSet keeps the right number of Pods. Pod names carry both: `web` + the ReplicaSet's hash + a random suffix.

Scaling is a change of the desired number:

```text
$ kubectl scale deployment web --replicas=3
$ kubectl get deployment web
NAME   READY   UP-TO-DATE   AVAILABLE   AGE
web    3/3     3            3           20s
```

### 3. A Service: one stable name for changing Pods

Pods come and go, and each new one gets a new IP. A Service gives them one stable name and virtual IP, and follows the Pods by label:

```yaml
# service.yaml
apiVersion: v1
kind: Service
metadata:
  name: web
spec:
  selector:
    app: web            # send traffic to Pods with this label
  ports:
    - port: 80          # the port the Service listens on
      targetPort: 80    # the port the container listens on
```

```text
$ kubectl get service web
NAME   TYPE        CLUSTER-IP      EXTERNAL-IP   PORT(S)   AGE
web    ClusterIP   10.43.234.154   <none>        80/TCP    0s

$ kubectl get endpointslices -l kubernetes.io/service-name=web
NAME        ADDRESSTYPE   PORTS   ENDPOINTS                          AGE
web-p5j2z   IPv4          80      10.42.0.14,10.42.0.12,10.42.0.13   0s
```

The endpoints are the three Pod IPs. From any other Pod in the cluster, the Service is reachable by name:

```text
$ kubectl run tmp --rm -i --restart=Never --image=busybox:1.37 -- \
    sh -c 'wget -qO- http://web | grep -o "<title>.*</title>"; nslookup web.default.svc.cluster.local'
<title>Welcome to nginx!</title>
Address: 10.43.234.154
```

The full name is `<service>.<namespace>.svc.cluster.local`; inside the same namespace, `web` is enough. To reach it from your own machine while learning, forward a local port:

```bash
kubectl port-forward svc/web 8080:80      # then open http://localhost:8080
```

For real traffic from outside the cluster you'd use an Ingress or a LoadBalancer Service ([how](/knowledge/kubernetes-essentials/#a-complete-deployment)).

### 4. Updating without downtime

Changing the Pod template, here the image, starts a **rolling update**: the Deployment creates a new ReplicaSet and moves Pods over gradually.

```text
$ kubectl set image deployment/web web=nginx:1.31
$ kubectl rollout status deployment/web
deployment "web" successfully rolled out
$ kubectl get replicasets
NAME             DESIRED   CURRENT   READY   AGE
web-69d5569566   3         3         3       13s     <- new version
web-84db55964f   0         0         0       45s     <- old version, kept for rollback
```

The old ReplicaSet is scaled to zero, not deleted, which is what makes `kubectl rollout undo deployment/web` possible.

### 5. Configuration from a ConfigMap

```text
$ kubectl create configmap web-config --from-literal=LOG_LEVEL=info
$ kubectl set env deployment/web --from=configmap/web-config
$ kubectl exec <a running web pod> -- printenv LOG_LEVEL
info
```

Changing the environment changes the Pod template, so it also triggers a rolling update: Pods read environment variables only when they start.

### Clean up

```bash
kubectl delete -f deployment.yaml -f service.yaml
kubectl delete configmap web-config
```

## kubectl for your first weeks

```bash
kubectl get pods                      # list (add -o wide for node and IP, --show-labels for labels)
kubectl get all                       # common objects in the current namespace
kubectl describe pod <name>           # details and events: start here when something is wrong
kubectl logs <pod>                    # container output (-f to follow, --previous after a crash)
kubectl exec -it <pod> -- sh          # a shell inside a container
kubectl apply -f file.yaml            # create or update from a manifest
kubectl delete -f file.yaml           # remove what a manifest created
kubectl get pods -n kube-system       # another namespace (-A for all of them)
kubectl explain pod.spec.containers   # field documentation
```

## Mistakes almost everyone makes once

- **Selector and labels don't match.** The API server rejects it: ``The Deployment "broken" is invalid: spec.template.metadata.labels: Invalid value: {"app":"website"}: `selector` does not match template `labels` ``. For a Service the same mismatch is silent: the Service simply has no endpoints.
- **Filtering by a label the object doesn't have.** `kubectl get deployments,pods -l app=web` listed the Pods but not the Deployment, because the Deployment above has no labels of its own; only its Pod template does.
- **Exec into a Pod that's shutting down.** Right after an update, `kubectl exec` picked an old Pod and failed with `cannot exec into a container in a completed pod`. Select a running Pod (`--field-selector=status.phase=Running`) or wait for the rollout to finish.
- **Editing a Pod instead of its Deployment.** Changes made to a Pod directly are lost the next time it's replaced. Change the manifest and apply it.
- **The `latest` tag.** You can't tell which version is running, and nodes may keep an old cached copy. Use explicit version tags.
- **Port names.** `containerPort` is what the container listens on, `targetPort` is where the Service sends traffic (should match it), `port` is what clients of the Service connect to, and `nodePort` exists only on NodePort Services.
- **The wrong namespace or cluster.** `No resources found` often just means you're looking in `default`. Check with `kubectl config get-contexts` and add `-n`.
- **YAML indentation.** Spaces only, never tabs; a field indented one level too far silently ends up somewhere else. `kubectl apply --dry-run=server -f file.yaml` catches most of these.

## Where to go next

- [Kubernetes essentials](/knowledge/kubernetes-essentials/): a production-style Deployment with probes, resources and security settings; debugging Pods status by status; NetworkPolicy; Helm; EKS.
- The official tutorials on kubernetes.io ("Learn Kubernetes Basics") and the interactive scenarios on killercoda.com.
- The CKAD certification for application developers, or CKA for cluster operators; both are hands-on exams.

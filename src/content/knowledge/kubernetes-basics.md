---
title: "Kubernetes basics: what it is, how the pieces fit together, and your first Deployment and Service"
summary: The foundation to read before Kubernetes essentials. What problem Kubernetes solves, its architecture drawn out with an everyday analogy, what each component does and what breaks when it fails, one kubectl apply followed through the whole cluster, and a hands-on walk from a Pod to a Deployment and a Service, with real output.
category: containers
tags: [Kubernetes, kubectl, Containers, Beginner]
created: 2026-11-23
---

For people with an IT background (servers, IPs, ports, DNS) who are new to Kubernetes. You need to know what a container is ([Docker in practice](/knowledge/docker-essentials/)). Every command below was run on Kubernetes 1.37 (k3s in Docker) exactly as written, and the outputs are copied from it. Afterwards, continue with [Kubernetes essentials](/knowledge/kubernetes-essentials/): probes, resources, debugging broken pods, NetworkPolicy, Helm and EKS.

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

In Kubernetes you write the **desired state** (a YAML manifest) and submit it. **Controllers** keep comparing it with the **actual state** and act to close any gap. That's why deleting a Pod that belongs to a Deployment doesn't stick: the Deployment wants two Pods, sees fewer, and creates new ones. You'll see exactly that in the hands-on part below.

## Architecture at a glance

A **cluster** is a group of machines that Kubernetes runs as one; each machine is a **node**. The **control plane** is the set of programs that decide what should run where. The nodes run your containers, wrapped in **Pods** (one or more containers sharing an IP).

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
NAME                                      READY   STATUS      RESTARTS      AGE
coredns-577d995dff-h6znp                  1/1     Running     0             4m12s
helm-install-gateway-api-crd-wg67q        0/1     Completed   0             4m12s
helm-install-traefik-bz56r                0/1     Completed   1 (87s ago)   4m12s
helm-install-traefik-crd-qp985            0/1     Completed   0             4m12s
local-path-provisioner-56c6584955-bpwqz   1/1     Running     0             4m12s
metrics-server-778c4649b4-tcbmt           1/1     Running     0             4m12s
svclb-traefik-35b3716d-hf5ll              2/2     Running     0             86s
traefik-68df944ff7-xpw74                  0/1     Running     0             86s
```

The `helm-install-*` Pods are one-off jobs that installed the add-ons; `Completed` is their normal end state.

On managed services like EKS, the provider runs the control plane and you only see your nodes.

## Following one `kubectl apply` through the cluster

What happens when you create the Deployment from hands-on step 2 below, as recorded in the cluster's events (`kubectl get events --sort-by=.lastTimestamp`):

1. **kubectl** sends the manifest to the **API server**, which authenticates you, validates the object and stores it in **etcd**.
2. The **Deployment controller** notices a new Deployment and creates a **ReplicaSet** for it (the object that keeps N identical Pods running):
   `ScalingReplicaSet  deployment/web  Scaled up replica set web-84db55964f from 0 to 2`
3. The **ReplicaSet controller** sees it needs two Pods and creates them, with no node assigned yet:
   `SuccessfulCreate  replicaset/web-84db55964f  Created pod: web-84db55964f-rb8lz`
4. The **scheduler** sees a Pod without a node, picks one and writes that down:
   `Scheduled  pod/web-84db55964f-rb8lz  Successfully assigned default/web-84db55964f-rb8lz to 705892ac34ad`
5. The **kubelet** on that node sees a Pod assigned to it, has the **container runtime** pull the image and start the container:
   `Pulled  Container image "nginx:1.30" already present on machine and can be accessed by the pod` → `Created` → `Started`
6. The kubelet reports the Pod as running, the **endpoints** (the Pod IPs a Service forwards to) of any matching Service are updated, and traffic can reach it.

No component told another one what to do. Each one watched the API server for objects in a state it's responsible for, and acted.

## A cluster to practice on

You need Docker and [kubectl](https://kubernetes.io/docs/tasks/tools/) on your machine; kubectl works with API servers up to one minor version older or newer than itself, so 1.36 to 1.38 fits this cluster. This note uses k3s, a lightweight Kubernetes distribution, in one Docker container. Make a working folder, `cd` into it, and run:

```bash
docker run -d --name k3s --privileged --tmpfs /run --tmpfs /var/run \
  -p 6443:6443 rancher/k3s:v1.37.2-k3s1 server
until docker cp k3s:/etc/rancher/k3s/k3s.yaml ./kubeconfig 2>/dev/null; do sleep 2; done
export KUBECONFIG=$PWD/kubeconfig
kubectl wait --for=condition=Ready node --all --timeout=120s
```

- A **kubeconfig** file holds a cluster's address and your credentials. The one k3s writes points at `https://127.0.0.1:6443`, which `-p 6443:6443` publishes on your machine.
- `KUBECONFIG` tells kubectl to use that file and leaves your own `~/.kube/config` alone. Run the `export` again in every new terminal.
- The first image pulls take a minute or two; Pods show `ContainerCreating` until they finish.

```text
$ kubectl get nodes
NAME           STATUS   ROLES           AGE   VERSION
705892ac34ad   Ready    control-plane   13s   v1.37.2+k3s1
```

The node is named after the container ID. kind, k3d and minikube also work for this note and set up the kubeconfig themselves; they weren't used to test it.

## Anatomy of a manifest

Every Kubernetes object has the same four parts. Save this one as `pod.yaml` in your working folder:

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
  strategy: {}
  template:
    metadata:
      labels:
        app: api
    spec:
      containers:
      - image: nginx:1.30
        name: nginx
        resources: {}
status: {}
```

The `{}` lines are empty placeholders; delete them when you save the file.

## Hands-on: from a Pod to a Deployment and a Service

### 1. A bare Pod

```bash
kubectl apply -f pod.yaml
kubectl wait --for=condition=Ready pod/hello --timeout=300s
kubectl get pod hello -o wide
kubectl describe pod hello       # the Events section at the end shows each step
```

```text
NAME    READY   STATUS    RESTARTS   AGE   IP           NODE           NOMINATED NODE   READINESS GATES
hello   1/1     Running   0          1s    10.42.0.11   705892ac34ad   <none>           <none>

Events:
  Type    Reason     Age   From               Message
  ----    ------     ----  ----               -------
  Normal  Scheduled  1s    default-scheduler  Successfully assigned default/hello to 705892ac34ad
  Normal  Pulled     1s    kubelet            spec.containers{web}: Container image "nginx:1.30" already present on machine and can be accessed by the pod
  Normal  Created    1s    kubelet            spec.containers{web}: Container created
  Normal  Started    1s    kubelet            spec.containers{web}: Container started
```

The first time, `Pulling` and `Pulled … in 24s` appear instead while the image downloads. Now delete it:

```text
$ kubectl delete pod hello
pod "hello" deleted from default namespace
$ kubectl get pods
No resources found in default namespace.
```

Nothing brings it back, because nothing manages a bare Pod. That's why you almost never create Pods directly.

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
deployment.apps/web created
$ kubectl rollout status deployment/web
deployment "web" successfully rolled out
$ kubectl get replicasets,pods
NAME                             DESIRED   CURRENT   READY   AGE
replicaset.apps/web-84db55964f   2         2         2       1s

NAME                       READY   STATUS    RESTARTS   AGE
pod/web-84db55964f-pr2hn   1/1     Running   0          1s
pod/web-84db55964f-rb8lz   1/1     Running   0          1s

$ kubectl delete pod -l app=web           # delete every Pod labelled app=web
pod "web-84db55964f-pr2hn" deleted from default namespace
pod "web-84db55964f-rb8lz" deleted from default namespace
$ kubectl get pods
NAME                   READY   STATUS    RESTARTS   AGE
web-84db55964f-v49zx   1/1     Running   0          1s     <- two new Pods, new names
web-84db55964f-vrh7z   1/1     Running   0          1s
```

The chain is **Deployment → ReplicaSet → Pods**: the Deployment manages ReplicaSets (one per version of your Pod template), and the ReplicaSet keeps the right number of Pods. Pod names carry both: `web` + the ReplicaSet's hash + a random suffix.

Scaling is a change of the desired number:

```text
$ kubectl scale deployment web --replicas=3
$ kubectl get deployment web
NAME   READY   UP-TO-DATE   AVAILABLE   AGE
web    3/3     3            3           4s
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
$ kubectl apply -f service.yaml
service/web created
$ kubectl get service web
NAME   TYPE        CLUSTER-IP     EXTERNAL-IP   PORT(S)   AGE
web    ClusterIP   10.43.20.161   <none>        80/TCP    0s

$ kubectl get endpointslices -l kubernetes.io/service-name=web
NAME        ADDRESSTYPE   PORTS   ENDPOINTS                          AGE
web-6dldw   IPv4          80      10.42.0.14,10.42.0.15,10.42.0.16   0s
```

**ClusterIP** is the Service's virtual IP, reachable only inside the cluster. Its **endpoints** are the IPs of the three Pods it currently forwards to (`kubectl get pods -o wide` shows the same IPs). From any Pod in the cluster, the Service is reachable by name:

```text
$ kubectl run tmp --rm -i --restart=Never --image=busybox:1.37 -- \
    sh -c 'wget -qO- http://web | grep -o "<title>.*</title>"; nslookup web.default.svc.cluster.local'
<title>Welcome to nginx!</title>
Server:		10.43.0.10
…
Name:	web.default.svc.cluster.local
Address: 10.43.20.161
pod "tmp" deleted from default namespace
```

The full name is `<service>.<namespace>.svc.cluster.local`; inside the same namespace, `web` is enough. To reach it from your own machine while learning, forward a local port; it runs until you press Ctrl+C, so test from a second terminal:

```text
$ kubectl port-forward svc/web 8080:80
Forwarding from 127.0.0.1:8080 -> 80

$ curl -s http://localhost:8080 | grep -o '<title>.*</title>'      # second terminal
<title>Welcome to nginx!</title>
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
web-69d5569566   3         3         3       35s     <- new version
web-84db55964f   0         0         0       73s     <- old version, kept for rollback
```

The old ReplicaSet is scaled to zero, not deleted, which is what makes `kubectl rollout undo deployment/web` possible.

### 5. Configuration from a ConfigMap

```text
$ kubectl create configmap web-config --from-literal=LOG_LEVEL=info
$ kubectl set env deployment/web --from=configmap/web-config
$ kubectl rollout status deployment/web
deployment "web" successfully rolled out
$ kubectl exec deploy/web -- printenv LOG_LEVEL
info
```

A **ConfigMap** stores non-secret settings as key-value pairs. Changing the environment changes the Pod template, so it also triggers a rolling update: Pods read environment variables only when they start. `kubectl exec deploy/web` picks one of the Deployment's Pods for you.

### Clean up

```bash
kubectl delete -f deployment.yaml -f service.yaml
kubectl delete configmap web-config
docker rm -f k3s && rm kubeconfig     # remove the whole practice cluster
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
- **Exec into a Pod that's shutting down.** Right after an update, `kubectl exec` with a Pod name copied earlier can hit an old Pod and fail with `cannot exec into a container in a completed pod`. Wait for `kubectl rollout status`, then use `kubectl exec deploy/web`.
- **Editing a Pod instead of its Deployment.** Changes made to a Pod directly are lost the next time it's replaced. Change the manifest and apply it.
- **The `latest` tag.** You can't tell which version is running, and nodes may keep an old cached copy. Use explicit version tags.
- **Port names.** `containerPort` is what the container listens on, `targetPort` is where the Service sends traffic (should match it), `port` is what clients of the Service connect to, and `nodePort` exists only on NodePort Services.
- **The wrong namespace or cluster.** `No resources found` often just means you're looking in `default`. Check with `kubectl config get-contexts` and add `-n`.
- **YAML indentation.** Spaces only, never tabs; a field indented one level too far silently ends up somewhere else. `kubectl apply --dry-run=server -f file.yaml` catches most of these.

## Where to go next

- [Kubernetes essentials](/knowledge/kubernetes-essentials/): a production-style Deployment with probes, resources and security settings; debugging Pods status by status; NetworkPolicy; Helm; EKS.
- The official tutorials on kubernetes.io ("Learn Kubernetes Basics") and the interactive scenarios on killercoda.com.
- The CKAD certification for application developers, or CKA for cluster operators; both are hands-on exams.

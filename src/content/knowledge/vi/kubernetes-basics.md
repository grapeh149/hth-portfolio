---
title: "Kubernetes cơ bản: nó là gì, các thành phần khớp với nhau thế nào, và Deployment, Service đầu tiên"
summary: Phần nền tảng nên đọc trước bài Kubernetes thực chiến. Kubernetes giải quyết vấn đề gì, kiến trúc của nó được vẽ ra kèm một phép so sánh đời thường, mỗi component làm gì và hỏng thì thấy gì, theo chân một lệnh kubectl apply đi qua cả cụm, và thực hành từ Pod tới Deployment và Service, kèm output thật.
---

Dành cho người có nền tảng IT (server, IP, cổng, DNS) nhưng mới với Kubernetes. Bạn cần biết container là gì ([Docker thực chiến](/vi/knowledge/docker-essentials/)). Mọi lệnh bên dưới đã được chạy nguyên văn trên Kubernetes 1.37 (k3s trong Docker), và output được chép từ chính cụm đó. Học xong bài này, đi tiếp với [Kubernetes thực chiến](/vi/knowledge/kubernetes-essentials/): probe, resource, debug pod lỗi, NetworkPolicy, Helm và EKS.

## Kubernetes giải quyết vấn đề gì

Với Docker trên một server, bạn tự quyết container chạy ở đâu, tự khởi động lại khi nó chết, và tự báo địa chỉ của nó cho các dịch vụ khác. Cách đó không còn ổn khi có nhiều server và nhiều dịch vụ:

- **Container này nên chạy ở đâu?** Trên server còn đủ CPU và bộ nhớ trống.
- **Nếu nó crash, hoặc cả server chết thì sao?** Tự động chạy lại ở chỗ khác.
- **Dịch vụ khác tìm nó bằng cách nào** khi IP đổi mỗi lần nó di chuyển?
- **Làm sao chạy năm bản sao, hoặc cập nhật tất cả mà không gián đoạn?**

Kubernetes trả lời cả bốn câu. Bạn mô tả thứ mình muốn ("ba bản sao của image này, gọi được bằng tên `web`"), và cụm giữ cho điều đó luôn đúng trên nhiều máy.

Nếu đã biết Docker và Compose, phần lớn ý tưởng ánh xạ thẳng sang:

| Docker / Compose | Kubernetes |
|---|---|
| `docker run` một container | Một **Pod** (một hoặc nhiều container dùng chung một IP) |
| Một service trong Compose với `replicas: 3` và `restart: always` | Một **Deployment** (giữ N Pod luôn chạy) |
| Tên service mà các container khác dùng để gọi | Một **Service** (tên và IP cố định đứng trước các Pod) |
| `-p 8080:80` | `kubectl port-forward`, Service kiểu NodePort hoặc LoadBalancer, hoặc Ingress |
| `-e`, `env_file` | `env`, **ConfigMap** và **Secret** |
| Một named volume | Một **PersistentVolumeClaim** |
| Một máy chạy Docker | Một **cụm (cluster)** gồm nhiều **node** |

## Ý tưởng đứng sau mọi thứ: trạng thái mong muốn

Kubernetes hoạt động như máy điều hoà. Bạn đặt nhiệt độ mong muốn; máy liên tục so với nhiệt độ trong phòng và bật tắt cho tới khi hai con số khớp nhau. Nó không bao giờ chạy "một lệnh làm mát căn phòng"; nó cứ kiểm tra mãi.

Trong Kubernetes, bạn viết **trạng thái mong muốn** (một manifest YAML) và gửi lên. Các **controller** liên tục so nó với **trạng thái thực tế** và hành động để thu hẹp mọi khoảng cách. Vì thế xoá một Pod thuộc về một Deployment không có tác dụng lâu: Deployment muốn hai Pod, thấy thiếu, nên tạo Pod mới. Bạn sẽ thấy đúng điều đó trong phần thực hành bên dưới.

## Kiến trúc trong một hình

**Cụm (cluster)** là một nhóm máy mà Kubernetes vận hành như một khối; mỗi máy là một **node**. **Control plane** là bộ chương trình quyết định cái gì chạy ở đâu. Các node chạy container của bạn, được bọc trong **Pod** (một hoặc nhiều container dùng chung một IP).

```plaintext
 bạn ──► kubectl apply -f deployment.yaml
                 │  request HTTPS
                 ▼
┌────────────────────── CONTROL PLANE ──────────────────────┐
│                                                           │
│  ┌────────────────┐            ┌───────────────────────┐  │
│  │ kube-apiserver │◄──────────►│ etcd                  │  │
│  │ cửa ra vào duy │            │ bộ nhớ của cụm: trạng │  │
│  │ nhất của cụm   │            │ thái mong muốn + thật │  │
│  └───▲─────────▲──┘            └───────────────────────┘  │
│      │         │                                          │
│  ┌───┴──────┐ ┌┴──────────────────────┐                   │
│  │scheduler │ │ controller-manager    │                   │
│  │chọn node │ │ vòng lặp điều khiển:  │                   │
│  │cho pod   │ │ đưa thực tế về đúng   │                   │
│  │          │ │ trạng thái mong muốn  │                   │
│  └──────────┘ └───────────────────────┘                   │
└─────────────────────────────▲─────────────────────────────┘
                              │ kubelet ở mọi node theo dõi API
                              │ server và báo cáo trạng thái
               ┌──────────────┴──────────────┐
┌──────────── NODE 1 ─────────┐ ┌──────────── NODE 2 ─────────┐
│ kubelet: chạy những gì      │ │ kubelet                     │
│ được giao cho node này      │ │                             │
│  └► container runtime       │ │  └► container runtime       │
│     ┌─────┐ ┌─────┐         │ │     ┌─────┐                 │
│     │ pod │ │ pod │         │ │     │ pod │                 │
│     └─────┘ └─────┘         │ │     └─────┘                 │
│ kube-proxy · CNI plugin     │ │ kube-proxy · CNI plugin     │
└─────────────────────────────┘ └─────────────────────────────┘
```

Có hai điều nên để ý trong hình. **Mọi thứ đều đi qua API server**: bạn, scheduler, các controller và mọi kubelet chỉ nói chuyện với nó, không bao giờ nói chuyện trực tiếp với nhau. Và **control plane quyết định, node thực hiện**: control plane không tự khởi động container nào; nó ghi lại điều cần xảy ra, và kubelet trên node được chọn làm cho điều đó xảy ra.

### Cũng chuyện đó, trong một nhà hàng

| Component | Nhiệm vụ | Trong nhà hàng |
|---|---|---|
| **kube-apiserver** | Cửa vào duy nhất. Kiểm tra bạn là ai và có được phép không, kiểm request hợp lệ, lưu vào etcd | Quầy nhận order: mọi order đều đi qua đây, không món nào được nấu nếu chưa order ở quầy |
| **etcd** | Database key-value có nhân bản, chứa toàn bộ trạng thái của cụm | Sổ order: bản ghi duy nhất về những gì đã được gọi và đã được phục vụ |
| **kube-scheduler** | Chọn node cho mỗi Pod mới, dựa trên tài nguyên còn trống và các ràng buộc | Quản lý sảnh, giao mỗi order cho một bếp còn chỗ |
| **kube-controller-manager** | Chạy các vòng lặp điều khiển (Deployment, ReplicaSet, Node, Job…) để trạng thái thực tế khớp với mong muốn | Bếp trưởng đi vòng quanh, so sổ order với quầy ra món: một món bị đổ, nên gọi làm lại |
| **cloud-controller-manager** | Làm việc với nhà cung cấp cloud: load balancer, volume, node | Người liên hệ nhà cung cấp, đặt bàn ghế và nguyên liệu từ bên ngoài |
| **kubelet** (mỗi node) | Theo dõi các Pod được giao cho node của nó, khởi động container, chạy probe, báo cáo trạng thái | Đầu bếp ở một bếp, nấu những món được giao và báo khi đã xong |
| **Container runtime** (containerd) | Thực sự kéo image và chạy container | Cái bếp nấu |
| **kube-proxy** và **CNI plugin** | Cấp IP cho mọi Pod và định tuyến traffic của Service tới đúng Pod | Người chạy bàn biết bếp nào có món và mang tới đúng bàn |
| **CoreDNS** (add-on) | Đổi tên Service như `web` thành địa chỉ IP | Bảng ghi bàn nào ở đâu |

### Hỏng một component thì thấy gì

| Nếu hỏng | Cái gì vẫn chạy | Bạn nhận thấy |
|---|---|---|
| API server | Pod đang chạy vẫn chạy và phục vụ | `kubectl` không kết nối được; không tạo, sửa hay scale được gì |
| etcd (hoặc mất quorum) | Pod đang chạy, trong một thời gian | API báo lỗi. Mất dữ liệu etcd là mất trạng thái của cụm, vì thế các cụm tự quản lý phải backup nó |
| Scheduler | Pod đang có | Pod mới nằm ở `Pending` mà không có sự kiện scheduling nào |
| Controller manager | Pod đang có | Pod bị xoá không được thay thế; Deployment không tiến triển |
| kubelet trên một node | Pod trên các node khác | Node chuyển sang `NotReady`; Pod của nó được chuyển sang chỗ khác sau 5 phút (mọi Pod đều được gắn mặc định toleration 300 giây cho node `not-ready` và `unreachable`) |
| CNI hoặc kube-proxy | Container vẫn chạy | Các Pod không gọi được nhau hay gọi Service |
| CoreDNS | Kết nối bằng IP | Tên như `web` không còn phân giải được |

**Control plane nằm ở đâu** tuỳ vào cách dựng cụm. Với kubeadm, các component của nó chạy thành Pod trong namespace `kube-system`. k3s gói chúng vào một tiến trình `k3s server` duy nhất (và với cụm một server, lưu trạng thái bằng SQLite phía sau một lớp tương thích etcd), vì vậy API server của cụm thử nghiệm này báo `[+]etcd ok` trong khi `kube-system` chỉ có các add-on:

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

Các Pod `helm-install-*` là job chạy một lần để cài add-on; `Completed` là trạng thái kết thúc bình thường của chúng.

Với dịch vụ managed như EKS, nhà cung cấp vận hành control plane và bạn chỉ thấy các node của mình.

## Theo chân một lệnh `kubectl apply` qua cả cụm

Những gì xảy ra khi bạn tạo Deployment ở bước thực hành 2 bên dưới, theo các sự kiện cụm ghi lại (`kubectl get events --sort-by=.lastTimestamp`):

1. **kubectl** gửi manifest tới **API server**, nơi xác thực bạn, kiểm object hợp lệ rồi lưu vào **etcd**.
2. **Deployment controller** thấy có Deployment mới và tạo một **ReplicaSet** cho nó (object giữ cho N Pod giống hệt nhau luôn chạy):
   `ScalingReplicaSet  deployment/web  Scaled up replica set web-84db55964f from 0 to 2`
3. **ReplicaSet controller** thấy cần hai Pod và tạo chúng, lúc này chưa được gán node nào:
   `SuccessfulCreate  replicaset/web-84db55964f  Created pod: web-84db55964f-rb8lz`
4. **Scheduler** thấy một Pod chưa có node, chọn một node và ghi lại:
   `Scheduled  pod/web-84db55964f-rb8lz  Successfully assigned default/web-84db55964f-rb8lz to 705892ac34ad`
5. **kubelet** trên node đó thấy có Pod được giao cho mình, bảo **container runtime** kéo image và khởi động container:
   `Pulled  Container image "nginx:1.30" already present on machine and can be accessed by the pod` → `Created` → `Started`
6. kubelet báo Pod đang chạy, **endpoint** (danh sách IP Pod mà Service chuyển traffic tới) của mọi Service khớp với Pod được cập nhật, và traffic tới được nó.

Không component nào ra lệnh cho component nào. Mỗi cái theo dõi API server để tìm những object ở trạng thái mà nó chịu trách nhiệm, rồi hành động.

## Một cụm để thực hành

Bạn cần Docker và [kubectl](https://kubernetes.io/docs/tasks/tools/) trên máy; kubectl làm việc được với API server cũ hơn hoặc mới hơn nó tối đa một minor version, nên bản 1.36 đến 1.38 dùng được với cụm này. Bài dùng k3s, một bản phân phối Kubernetes gọn nhẹ, chạy trong một container Docker. Tạo một thư mục làm việc, `cd` vào đó rồi chạy:

```bash
docker run -d --name k3s --privileged --tmpfs /run --tmpfs /var/run \
  -p 6443:6443 rancher/k3s:v1.37.2-k3s1 server
until docker cp k3s:/etc/rancher/k3s/k3s.yaml ./kubeconfig 2>/dev/null; do sleep 2; done
export KUBECONFIG=$PWD/kubeconfig
kubectl wait --for=condition=Ready node --all --timeout=120s
```

- File **kubeconfig** chứa địa chỉ của cụm và thông tin đăng nhập của bạn. File do k3s tạo trỏ tới `https://127.0.0.1:6443`, cổng mà `-p 6443:6443` mở ra trên máy bạn.
- `KUBECONFIG` bảo kubectl dùng file đó và không đụng tới `~/.kube/config` của bạn. Mở terminal mới thì chạy lại lệnh `export`.
- Lần kéo image đầu tiên mất một hai phút; trong lúc đó Pod ở trạng thái `ContainerCreating`.

```text
$ kubectl get nodes
NAME           STATUS   ROLES           AGE   VERSION
705892ac34ad   Ready    control-plane   13s   v1.37.2+k3s1
```

Node được đặt tên theo ID của container. kind, k3d và minikube cũng dùng được cho bài này và tự thiết lập kubeconfig; chúng không được dùng để kiểm bài.

## Cấu trúc của một manifest

Mọi object trong Kubernetes đều có bốn phần giống nhau. Lưu object này thành `pod.yaml` trong thư mục làm việc:

```yaml
apiVersion: v1          # nhóm API và phiên bản định nghĩa loại object này
kind: Pod               # loại object
metadata:               # danh tính: tên, namespace, label
  name: hello
  labels:
    app: hello
spec:                   # trạng thái mong muốn: thứ bạn muốn
  containers:
    - name: web
      image: nginx:1.30
      ports:
        - containerPort: 80
# status:               # trạng thái thực tế: do cụm điền vào, không bao giờ do bạn
```

- **Label** là các nhãn key-value (`app: hello`). **Selector** tìm object theo label; đó là cách một Deployment biết Pod nào thuộc về nó và cách một Service biết gửi traffic tới đâu.
- **Namespace** gom nhóm các object (`default`, `kube-system`, `staging` của riêng bạn…). Tên chỉ cần là duy nhất trong một namespace.
- `kubectl explain deployment.spec` giải thích mọi trường mà không cần rời terminal.
- Đừng viết manifest từ con số 0; để kubectl sinh khung sẵn:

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

Các dòng `{}` là chỗ trống giữ chỗ; xoá chúng khi lưu file.

## Thực hành: từ Pod tới Deployment và Service

### 1. Một Pod đơn lẻ

```bash
kubectl apply -f pod.yaml
kubectl wait --for=condition=Ready pod/hello --timeout=300s
kubectl get pod hello -o wide
kubectl describe pod hello       # phần Events ở cuối cho thấy từng bước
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

Lần chạy đầu tiên, bạn sẽ thấy `Pulling` và `Pulled … in 24s` trong lúc image được tải về. Giờ xoá Pod:

```text
$ kubectl delete pod hello
pod "hello" deleted from default namespace
$ kubectl get pods
No resources found in default namespace.
```

Không gì đưa nó trở lại, vì không có gì quản lý một Pod đơn lẻ. Đó là lý do hầu như không bao giờ tạo Pod trực tiếp.

### 2. Một Deployment, và khả năng tự phục hồi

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
      app: web          # "Pod của tôi là những Pod có nhãn app=web"
  template:             # Pod cần tạo, được nhân lên cho mỗi bản sao
    metadata:
      labels:
        app: web        # phải khớp với selector ở trên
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

$ kubectl delete pod -l app=web           # xoá mọi Pod có nhãn app=web
pod "web-84db55964f-pr2hn" deleted from default namespace
pod "web-84db55964f-rb8lz" deleted from default namespace
$ kubectl get pods
NAME                   READY   STATUS    RESTARTS   AGE
web-84db55964f-v49zx   1/1     Running   0          1s     <- hai Pod mới, tên mới
web-84db55964f-vrh7z   1/1     Running   0          1s
```

Chuỗi quan hệ là **Deployment → ReplicaSet → Pod**: Deployment quản lý ReplicaSet (mỗi phiên bản của Pod template một ReplicaSet), còn ReplicaSet giữ đúng số lượng Pod. Tên Pod mang cả hai: `web` + hash của ReplicaSet + một đuôi ngẫu nhiên.

Scale chỉ là thay đổi con số mong muốn:

```text
$ kubectl scale deployment web --replicas=3
$ kubectl get deployment web
NAME   READY   UP-TO-DATE   AVAILABLE   AGE
web    3/3     3            3           4s
```

### 3. Service: một tên cố định cho các Pod luôn thay đổi

Pod đến rồi đi, và mỗi Pod mới có một IP mới. Service cho chúng một tên và một IP ảo cố định, và bám theo các Pod bằng label:

```yaml
# service.yaml
apiVersion: v1
kind: Service
metadata:
  name: web
spec:
  selector:
    app: web            # gửi traffic tới các Pod có nhãn này
  ports:
    - port: 80          # cổng Service lắng nghe
      targetPort: 80    # cổng container lắng nghe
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

**ClusterIP** là IP ảo của Service, chỉ gọi được từ bên trong cụm. Các **endpoint** của nó là IP của ba Pod mà nó đang chuyển traffic tới (`kubectl get pods -o wide` cho thấy đúng các IP này). Từ bất kỳ Pod nào trong cụm, Service gọi được bằng tên:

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

Tên đầy đủ là `<service>.<namespace>.svc.cluster.local`; trong cùng namespace, chỉ cần `web`. Để truy cập từ máy của mình trong lúc học, chuyển tiếp một cổng cục bộ; lệnh chạy cho tới khi bạn bấm Ctrl+C, nên hãy kiểm từ terminal thứ hai:

```text
$ kubectl port-forward svc/web 8080:80
Forwarding from 127.0.0.1:8080 -> 80

$ curl -s http://localhost:8080 | grep -o '<title>.*</title>'      # terminal thứ hai
<title>Welcome to nginx!</title>
```

Với traffic thật từ ngoài cụm, bạn sẽ dùng Ingress hoặc Service kiểu LoadBalancer ([cách làm](/vi/knowledge/kubernetes-essentials/#một-deployment-đầy-đủ)).

### 4. Cập nhật không gián đoạn

Thay đổi Pod template, ở đây là image, sẽ bắt đầu một **rolling update**: Deployment tạo một ReplicaSet mới và chuyển dần các Pod sang.

```text
$ kubectl set image deployment/web web=nginx:1.31
$ kubectl rollout status deployment/web
deployment "web" successfully rolled out
$ kubectl get replicasets
NAME             DESIRED   CURRENT   READY   AGE
web-69d5569566   3         3         3       35s     <- phiên bản mới
web-84db55964f   0         0         0       73s     <- phiên bản cũ, giữ lại để rollback
```

ReplicaSet cũ được hạ về 0 chứ không bị xoá, nhờ vậy mới có `kubectl rollout undo deployment/web`.

### 5. Cấu hình từ ConfigMap

```text
$ kubectl create configmap web-config --from-literal=LOG_LEVEL=info
$ kubectl set env deployment/web --from=configmap/web-config
$ kubectl rollout status deployment/web
deployment "web" successfully rolled out
$ kubectl exec deploy/web -- printenv LOG_LEVEL
info
```

**ConfigMap** lưu các thiết lập không bí mật dưới dạng key-value. Đổi biến môi trường là đổi Pod template, nên nó cũng kích hoạt một lần rolling update: Pod chỉ đọc biến môi trường lúc khởi động. `kubectl exec deploy/web` tự chọn một Pod của Deployment.

### Dọn dẹp

```bash
kubectl delete -f deployment.yaml -f service.yaml
kubectl delete configmap web-config
docker rm -f k3s && rm kubeconfig     # xoá luôn cụm thực hành
```

## kubectl cho những tuần đầu

```bash
kubectl get pods                      # liệt kê (thêm -o wide để thấy node và IP, --show-labels để thấy label)
kubectl get all                       # các object thông dụng trong namespace hiện tại
kubectl describe pod <tên>            # chi tiết và sự kiện: bắt đầu từ đây khi có gì sai
kubectl logs <pod>                    # output của container (-f để theo dõi, --previous sau khi crash)
kubectl exec -it <pod> -- sh          # mở shell bên trong container
kubectl apply -f file.yaml            # tạo hoặc cập nhật từ manifest
kubectl delete -f file.yaml           # xoá những gì manifest đã tạo
kubectl get pods -n kube-system       # namespace khác (-A cho tất cả)
kubectl explain pod.spec.containers   # tài liệu cho từng trường
```

## Những lỗi hầu như ai cũng mắc một lần

- **Selector và label không khớp.** API server từ chối: ``The Deployment "broken" is invalid: spec.template.metadata.labels: Invalid value: {"app":"website"}: `selector` does not match template `labels` ``. Với Service, cùng sự không khớp đó lại im lặng: Service đơn giản là không có endpoint nào.
- **Lọc theo một label mà object không có.** `kubectl get deployments,pods -l app=web` liệt kê các Pod nhưng không có Deployment, vì Deployment ở trên không có label của riêng nó; chỉ Pod template của nó có.
- **Exec vào một Pod đang tắt.** Ngay sau khi cập nhật, `kubectl exec` với tên Pod chép từ trước có thể trúng một Pod cũ và báo lỗi `cannot exec into a container in a completed pod`. Chờ `kubectl rollout status` xong rồi dùng `kubectl exec deploy/web`.
- **Sửa Pod thay vì sửa Deployment.** Thay đổi làm trực tiếp trên Pod sẽ mất ở lần Pod bị thay tiếp theo. Hãy sửa manifest rồi apply.
- **Tag `latest`.** Không biết phiên bản nào đang chạy, và node có thể giữ một bản cache cũ. Dùng tag phiên bản rõ ràng.
- **Tên các cổng.** `containerPort` là cổng container lắng nghe, `targetPort` là nơi Service gửi traffic tới (nên khớp với nó), `port` là cổng mà client của Service kết nối tới, còn `nodePort` chỉ có trên Service kiểu NodePort.
- **Nhầm namespace hoặc nhầm cụm.** `No resources found` nhiều khi chỉ có nghĩa là bạn đang xem ở `default`. Kiểm bằng `kubectl config get-contexts` và thêm `-n`.
- **Thụt lề YAML.** Chỉ dùng dấu cách, không bao giờ dùng tab; một trường thụt sâu thêm một bậc sẽ lặng lẽ rơi vào chỗ khác. `kubectl apply --dry-run=server -f file.yaml` bắt được phần lớn lỗi kiểu này.

## Đi tiếp từ đây

- [Kubernetes thực chiến](/vi/knowledge/kubernetes-essentials/): một Deployment kiểu production với probe, resource và thiết lập bảo mật; debug Pod theo từng trạng thái; NetworkPolicy; Helm; EKS.
- Các tutorial chính thức trên kubernetes.io ("Learn Kubernetes Basics") và các bài thực hành tương tác trên killercoda.com.
- Chứng chỉ CKAD cho lập trình viên ứng dụng, hoặc CKA cho người vận hành cụm; cả hai đều là bài thi thực hành.

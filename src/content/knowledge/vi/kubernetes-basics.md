---
title: "Kubernetes cơ bản: nó là gì, các thành phần khớp với nhau thế nào, và Deployment, Service đầu tiên"
summary: Phần nền tảng nên đọc trước bài Kubernetes thực chiến. Kubernetes giải quyết vấn đề gì, kiến trúc của nó được vẽ ra kèm một phép so sánh đời thường, mỗi component làm gì và hỏng thì thấy gì, theo chân một lệnh kubectl apply đi qua cả cụm, và thực hành từ Pod tới Deployment và Service, kèm output thật.
---

Mọi thứ bên dưới đã được chạy trên một cụm Kubernetes 1.37 (k3s trong Docker); các output được chép từ chính cụm đó. Bài giả định bạn đã biết container là gì ([Docker thực chiến](/vi/knowledge/docker-essentials/)). Học xong bài này, đi tiếp với [Kubernetes thực chiến](/vi/knowledge/kubernetes-essentials/): probe, resource, debug pod lỗi, NetworkPolicy, Helm và EKS.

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

Trong Kubernetes, bạn viết **trạng thái mong muốn** (một manifest YAML) và gửi lên. Các **controller** liên tục so nó với **trạng thái thực tế** và hành động để thu hẹp mọi khoảng cách. Vì thế xoá một Pod thuộc về một Deployment không có tác dụng lâu: Deployment muốn ba, thấy còn hai, nên tạo thêm một. Bạn sẽ thấy đúng điều đó trong phần thực hành bên dưới.

## Kiến trúc trong một hình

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
coredns-577d995dff-lk97b                  Running
local-path-provisioner-56c6584955-ws8cr   Running
metrics-server-778c4649b4-6tdlt           Running
traefik-68df944ff7-pwmnz                  Running
```

Với dịch vụ managed như EKS, nhà cung cấp vận hành control plane và bạn chỉ thấy các node của mình.

## Theo chân một lệnh `kubectl apply` qua cả cụm

Những gì xảy ra khi bạn tạo một Deployment, theo các sự kiện cụm ghi lại (`kubectl get events --sort-by=.lastTimestamp`):

1. **kubectl** gửi manifest tới **API server**, nơi xác thực bạn, kiểm object hợp lệ rồi lưu vào **etcd**.
2. **Deployment controller** thấy có Deployment mới và tạo một ReplicaSet cho nó:
   `ScalingReplicaSet  deployment/events-demo  Scaled up replica set events-demo-5544745945 from 0 to 1`
3. **ReplicaSet controller** thấy cần một Pod và tạo nó, lúc này chưa được gán node nào:
   `SuccessfulCreate  replicaset/events-demo-5544745945  Created pod: events-demo-5544745945-2rf9c`
4. **Scheduler** thấy một Pod chưa có node, chọn một node và ghi lại:
   `Scheduled  pod/events-demo-…-2rf9c  Successfully assigned default/events-demo-…-2rf9c to bdbed47704e5`
5. **kubelet** trên node đó thấy có Pod được giao cho mình, bảo **container runtime** kéo image và khởi động container:
   `Pulled … Container image "nginx:1.30" already present on machine` → `Created` → `Started`
6. kubelet báo Pod đang chạy, **endpoint** của mọi Service khớp với Pod được cập nhật, và traffic tới được nó.

Không component nào ra lệnh cho component nào. Mỗi cái theo dõi API server để tìm những object ở trạng thái mà nó chịu trách nhiệm, rồi hành động. Đó là toàn bộ kiến trúc gói trong một câu.

## Một cụm để thực hành

Bạn cần `kubectl` và một cụm nhỏ trên máy. Cách nào dưới đây cũng được:

- **kind** (Kubernetes trong Docker): `kind create cluster --name lab`, rồi `kubectl cluster-info --context kind-lab`; xoá bằng `kind delete cluster --name lab`.
- **k3d** (k3s trong Docker) hoặc **minikube**.
- **k3s trong Docker**, dùng cho bài này: `docker run -d --name k3s --privileged --tmpfs /run --tmpfs /var/run rancher/k3s:v1.37.2-k3s1 server`, rồi chạy `kubectl` bên trong bằng `docker exec k3s kubectl get nodes`.

```text
$ kubectl get nodes
NAME           STATUS   ROLES           AGE   VERSION
bdbed47704e5   Ready    control-plane   3s    v1.37.2+k3s1
```

## Cấu trúc của một manifest

Mọi object trong Kubernetes đều có bốn phần giống nhau:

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
  template:
    metadata:
      labels:
        app: api
    spec:
      containers:
      - image: nginx:1.30
        name: nginx
```

## Thực hành: từ Pod tới Deployment và Service

### 1. Một Pod đơn lẻ

```bash
kubectl apply -f pod.yaml        # manifest ở trên
kubectl get pod hello -o wide
kubectl describe pod hello       # phần Events cho thấy từng bước
kubectl delete pod hello
```

```text
Normal  Scheduled  default-scheduler  Successfully assigned default/hello to bdbed47704e5
Normal  Pulling    kubelet            spec.containers{web}: Pulling image "nginx:1.30"
Normal  Pulled     kubelet            spec.containers{web}: Successfully pulled image "nginx:1.30" in 24.26s
Normal  Created    kubelet            spec.containers{web}: Container created
Normal  Started    kubelet            spec.containers{web}: Container started
```

Sau `kubectl delete pod hello`, `kubectl get pods` trả lời `No resources found in default namespace.` Không gì đưa nó trở lại, vì không có gì quản lý một Pod đơn lẻ. Đó là lý do hầu như không bao giờ tạo Pod trực tiếp.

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
$ kubectl get replicasets,pods
replicaset.apps/web-84db55964f   2   2   2   1s
pod/web-84db55964f-cr8mx         1/1     Running   0          1s
pod/web-84db55964f-sxmf7         1/1     Running   0          1s

$ kubectl delete pod web-84db55964f-cr8mx
$ kubectl get pods
web-84db55964f-bwmjs   1/1     Running   0          6s     <- một Pod mới thay thế Pod vừa xoá
web-84db55964f-sxmf7   1/1     Running   0          7s
```

Chuỗi quan hệ là **Deployment → ReplicaSet → Pod**: Deployment quản lý ReplicaSet (mỗi phiên bản của Pod template một ReplicaSet), còn ReplicaSet giữ đúng số lượng Pod. Tên Pod mang cả hai: `web` + hash của ReplicaSet + một đuôi ngẫu nhiên.

Scale chỉ là thay đổi con số mong muốn:

```text
$ kubectl scale deployment web --replicas=3
$ kubectl get deployment web
NAME   READY   UP-TO-DATE   AVAILABLE   AGE
web    3/3     3            3           20s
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
$ kubectl get service web
NAME   TYPE        CLUSTER-IP      EXTERNAL-IP   PORT(S)   AGE
web    ClusterIP   10.43.234.154   <none>        80/TCP    0s

$ kubectl get endpointslices -l kubernetes.io/service-name=web
NAME        ADDRESSTYPE   PORTS   ENDPOINTS                          AGE
web-p5j2z   IPv4          80      10.42.0.14,10.42.0.12,10.42.0.13   0s
```

Các endpoint chính là IP của ba Pod. Từ bất kỳ Pod nào khác trong cụm, Service gọi được bằng tên:

```text
$ kubectl run tmp --rm -i --restart=Never --image=busybox:1.37 -- \
    sh -c 'wget -qO- http://web | grep -o "<title>.*</title>"; nslookup web.default.svc.cluster.local'
<title>Welcome to nginx!</title>
Address: 10.43.234.154
```

Tên đầy đủ là `<service>.<namespace>.svc.cluster.local`; trong cùng namespace, chỉ cần `web`. Để truy cập từ máy của mình trong lúc học, chuyển tiếp một cổng cục bộ:

```bash
kubectl port-forward svc/web 8080:80      # rồi mở http://localhost:8080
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
web-69d5569566   3         3         3       13s     <- phiên bản mới
web-84db55964f   0         0         0       45s     <- phiên bản cũ, giữ lại để rollback
```

ReplicaSet cũ được hạ về 0 chứ không bị xoá, nhờ vậy mới có `kubectl rollout undo deployment/web`.

### 5. Cấu hình từ ConfigMap

```text
$ kubectl create configmap web-config --from-literal=LOG_LEVEL=info
$ kubectl set env deployment/web --from=configmap/web-config
$ kubectl exec <một pod web đang chạy> -- printenv LOG_LEVEL
info
```

Đổi biến môi trường là đổi Pod template, nên nó cũng kích hoạt một lần rolling update: Pod chỉ đọc biến môi trường lúc khởi động.

### Dọn dẹp

```bash
kubectl delete -f deployment.yaml -f service.yaml
kubectl delete configmap web-config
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
- **Exec vào một Pod đang tắt.** Ngay sau khi cập nhật, `kubectl exec` chọn trúng một Pod cũ và báo lỗi `cannot exec into a container in a completed pod`. Hãy chọn Pod đang chạy (`--field-selector=status.phase=Running`) hoặc chờ rollout xong.
- **Sửa Pod thay vì sửa Deployment.** Thay đổi làm trực tiếp trên Pod sẽ mất ở lần Pod bị thay tiếp theo. Hãy sửa manifest rồi apply.
- **Tag `latest`.** Không biết phiên bản nào đang chạy, và node có thể giữ một bản cache cũ. Dùng tag phiên bản rõ ràng.
- **Tên các cổng.** `containerPort` là cổng container lắng nghe, `targetPort` là nơi Service gửi traffic tới (nên khớp với nó), `port` là cổng mà client của Service kết nối tới, còn `nodePort` chỉ có trên Service kiểu NodePort.
- **Nhầm namespace hoặc nhầm cụm.** `No resources found` nhiều khi chỉ có nghĩa là bạn đang xem ở `default`. Kiểm bằng `kubectl config get-contexts` và thêm `-n`.
- **Thụt lề YAML.** Chỉ dùng dấu cách, không bao giờ dùng tab; một trường thụt sâu thêm một bậc sẽ lặng lẽ rơi vào chỗ khác. `kubectl apply --dry-run=server -f file.yaml` bắt được phần lớn lỗi kiểu này.

## Đi tiếp từ đây

- [Kubernetes thực chiến](/vi/knowledge/kubernetes-essentials/): một Deployment kiểu production với probe, resource và thiết lập bảo mật; debug Pod theo từng trạng thái; NetworkPolicy; Helm; EKS.
- Các tutorial chính thức trên kubernetes.io ("Learn Kubernetes Basics") và các bài thực hành tương tác trên killercoda.com.
- Chứng chỉ CKAD cho lập trình viên ứng dụng, hoặc CKA cho người vận hành cụm; cả hai đều là bài thi thực hành.

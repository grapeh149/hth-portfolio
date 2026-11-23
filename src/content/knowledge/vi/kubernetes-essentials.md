---
title: "Kubernetes thực chiến: các object dùng hằng ngày, và cách debug pod không chạy"
summary: Kubernetes hoạt động thế nào, một Deployment đầy đủ probe, resource và cấu hình bảo mật, Service và Ingress, ConfigMap và Secret, request và limit, rollout và rollback, hướng dẫn xử lý pod lỗi theo từng trạng thái kèm thông báo lỗi thật, NetworkPolicy, Helm 4, và những điểm riêng của EKS.
---

Dành cho người deploy và vận hành ứng dụng trên Kubernetes. Nếu Pod, Deployment và Service còn mới, hãy đọc [Kubernetes cơ bản](/vi/knowledge/kubernetes-basics/) trước: bài đó giải thích kiến trúc (API server, etcd, scheduler, controller, kubelet) mà bài này dựa vào; phần container nằm ở [Docker thực chiến](/vi/knowledge/docker-essentials/). Mọi thứ trong bài đã được chạy trên Kubernetes 1.37 (k3s trong Docker) với Helm 4.3, kiểm lại lần gần nhất ngày 23/11/2026; các thông báo lỗi được chép từ chính cụm đó.

## Các object dùng nhiều nhất

Vì controller liên tục đối chiếu, đừng sửa tay trên node hay trong Pod: hãy sửa manifest; mọi thay đổi trực tiếp sẽ bị ghi đè hoặc mất khi Pod bị thay.

| Object | Dùng để |
|---|---|
| Pod | Một hoặc nhiều container dùng chung IP và volume. Dùng xong bỏ: đừng tạo Pod trần cho ứng dụng |
| Deployment | Giữ N Pod giống nhau luôn chạy và thay dần khi cập nhật (ứng dụng stateless) |
| StatefulSet | Pod có tên cố định và mỗi Pod một persistent volume riêng (database, hàng đợi) |
| DaemonSet | Mỗi node một Pod (gửi log, node_exporter, agent của CNI) |
| Job / CronJob | Chạy tới khi xong, một lần hoặc theo lịch |
| Service | IP ảo và tên DNS cố định đứng trước một nhóm Pod thay đổi liên tục |
| Ingress / Gateway | Định tuyến HTTP từ ngoài cluster vào Service |
| ConfigMap / Secret | Cấu hình và thông tin xác thực, dưới dạng biến môi trường hoặc file |
| PersistentVolumeClaim | Yêu cầu một vùng lưu trữ còn nguyên sau khi Pod restart |
| Namespace | Phạm vi cho tên, quyền (RBAC), quota và network policy |

## Một Deployment đầy đủ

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
      maxUnavailable: 0 # không bao giờ xuống dưới 2 pod ready trong lúc rollout
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: nginxinc/nginx-unprivileged:1.31-alpine # nghe cổng 8080, chạy bằng user không phải root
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
              mountPath: /tmp # nginx cần một chỗ ghi được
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
  ingressClassName: traefik # ingress controller sẽ xử lý Ingress này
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

Một request đi tới Pod như thế nào khi đã có đủ bốn object:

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
   ready          ready          chưa ready: bỏ qua
```

- **Label nối mọi thứ với nhau.** `selector` của Deployment phải khớp label trong Pod template, và `selector` của Service quyết định Pod nào nhận traffic. Gõ sai ở đó không báo lỗi gì, chỉ ra một Service không có endpoint.
- **Đặt tên cho cổng** (`http`) và trỏ `targetPort` cùng probe tới tên đó, để khi đổi cổng container chỉ phải sửa một chỗ.
- **`maxUnavailable: 0`** nghĩa là rollout chỉ gỡ một Pod cũ sau khi đã có một Pod mới ready. Khi image mới hỏng, các Pod cũ vẫn phục vụ và rollout chỉ đơn giản dừng lại.
- **`securityContext`** ở trên là thứ phần lớn policy (Pod Security Standards mức "restricted", Kyverno, Gatekeeper) yêu cầu: không chạy root, không leo thang đặc quyền, root filesystem chỉ đọc, không có Linux capability nào. Image nào cần ghi file thì cấp cho nó một `emptyDir`.
- **Ingress cần một controller** mới làm được gì, và `ingressClassName` chọn controller nào. Lưu ý rằng **controller Ingress-NGINX của cộng đồng đã ngừng bảo trì từ tháng 3/2026**: không còn bản phát hành hay bản vá bảo mật nào. Bản thân Ingress API vẫn chạy với các controller khác (Traefik, HAProxy, các controller dựa trên Envoy, AWS Load Balancer Controller), và **Gateway API** là lựa chọn kế nhiệm cho hệ thống mới.

Kiểm trước khi apply, và xem cái gì sẽ thay đổi:

```bash
kubectl apply --dry-run=server -f web.yaml   # API server kiểm tra, không lưu gì
kubectl diff -f web.yaml                     # thay đổi gì so với object đang chạy
kubectl apply -f web.yaml
kubectl rollout status deployment/web
```

## ConfigMap và Secret

- **Secret chỉ được mã base64**, không phải mã hoá: ai `get` được là đọc được. Giới hạn quyền bằng RBAC, bật mã hoá at rest cho etcd (trên EKS là envelope encryption với KMS), và đừng để giá trị secret thật nằm trong git: External Secrets Operator (đọc từ AWS Secrets Manager hoặc Vault), Sealed Secrets, hoặc SOPS.
- Tạo Secret từ file để giá trị không nằm trong lịch sử shell: `kubectl create secret generic web-secrets --from-file=db-password=./db-password.txt`.
- **Biến môi trường chỉ được đọc một lần, lúc container khởi động.** Đổi ConfigMap hay Secret không làm thay đổi Pod đang chạy; hãy chạy `kubectl rollout restart deployment/web`. Giá trị mount dưới dạng file (không dùng `subPath`) được cập nhật tại chỗ sau một lúc, nhưng chỉ có tác dụng nếu ứng dụng đọc lại file.
- Pod tham chiếu tới Secret hay ConfigMap không tồn tại sẽ không khởi động (`CreateContainerConfigError`, xem bên dưới). Nó tự hồi phục khi object được tạo.

## Request, limit và QoS

- **Request** là phần scheduler giữ chỗ trên node. Pod có request không vừa node nào sẽ nằm ở `Pending`. Request cũng là cơ sở để chia CPU và để Horizontal Pod Autoscaler tính phần trăm.
- **Limit** được áp khi chạy, mỗi loại tài nguyên một kiểu. Vượt **CPU limit**, container bị **bóp (throttle)**: chạy chậm hơn, không bị giết. Vượt **memory limit**, container bị **giết** (`OOMKilled`, mã thoát 137) rồi khởi động lại.
- **Mặc định thực tế**: luôn đặt request cho CPU và bộ nhớ; đặt memory limit bằng memory request, để Pod không phình vào phần bộ nhớ mà node không có; bỏ CPU limit trừ khi cần cô lập cứng, vì throttling gây ra những đợt tăng độ trễ rất khó lần ra.
- **QoS class** quyết định ai bị đuổi trước khi node thiếu bộ nhớ: `BestEffort` (không có request hay limit) trước tiên, rồi `Burstable`, và `Guaranteed` (request bằng limit cho mọi tài nguyên) sau cùng.

## Probe

| Probe | Trả lời câu hỏi | Khi thất bại |
|---|---|---|
| `readinessProbe` | Pod này nhận traffic được chưa? | Bị gỡ khỏi endpoint của Service; không bị restart |
| `livenessProbe` | Tiến trình có kẹt tới mức không tự hồi phục được không? | Container bị restart |
| `startupProbe` | Ứng dụng khởi động chậm đã khởi động xong chưa? | Liveness và readiness chờ tới khi nó thành công |

- **Đừng bao giờ kiểm phụ thuộc trong liveness probe.** Nếu database chết và liveness probe của mọi Pod đều kiểm database, Kubernetes sẽ restart tất cả liên tục, biến sự cố database thành sập toàn bộ. Liveness chỉ nên kiểm chính tiến trình.
- Readiness có thể kiểm những gì Pod cần để phục vụ request, để traffic không đổ vào Pod không xử lý được.
- Với ứng dụng khởi động lâu, dùng `startupProbe` thay vì đặt `initialDelaySeconds` thật lớn cho liveness probe.

## Rollout và rollback

```bash
kubectl set image deployment/web web=registry.example.com/web:1.4.3   # hoặc sửa manifest rồi apply
kubectl rollout status deployment/web
kubectl rollout history deployment/web
kubectl rollout undo deployment/web          # quay về revision trước
kubectl rollout restart deployment/web       # Pod mới với cùng spec (sau khi đổi Secret)
```

Khi thử rollout sang một image hỏng với Deployment ở trên, Pod mới nằm ở `ImagePullBackOff` trong khi cả hai Pod cũ vẫn chạy, nên không có gì bị sập. `kubectl rollout undo` sửa được, kèm một cảnh báo đáng biết: `Warning: resource deployments/web was previously managed with 'kubectl apply'. Rolling back will not update the kubectl.kubernetes.io/last-applied-configuration annotation, which may cause unexpected behavior on future 'kubectl apply' operations.`, tức Deployment sẽ lệch khỏi cấu hình apply gần nhất. Nếu manifest nằm trong git (và với GitOps thì bắt buộc), hãy rollback bằng cách revert commit rồi apply lại.

## Khi pod không chạy

Bắt đầu với ba lệnh; gộp lại chúng giải thích được phần lớn sự cố:

```bash
kubectl get pods                                  # STATUS và RESTARTS
kubectl describe pod <pod>                        # phần Events ở cuối
kubectl logs <pod> --previous                     # output của container trước lần restart gần nhất
kubectl get events --sort-by=.lastTimestamp       # mọi sự kiện gần đây trong namespace
```

Pod có thể kẹt ở đâu trên đường đi, và trạng thái bạn sẽ thấy:

```plaintext
 kubectl apply
      │
      ▼
 1. Xếp được lên     ── không ─► Pending
    node?                        (Insufficient cpu, taint,
      │ có                        volume ở AZ khác)
      ▼
 2. Kéo được image,  ── không ─► ImagePullBackOff,
    đủ cấu hình?                 ErrImagePull,
      │ có                       CreateContainerConfigError
      ▼
 3. Tiến trình       ── không ─► CrashLoopBackOff,
    chạy bền?                    OOMKilled
      │ có
      ▼
 4. Readiness        ── không ─► Running nhưng 0/1 READY:
    probe đạt?                   không nhận traffic
      │ có
      ▼
 1/1 READY: có trong endpoint của Service
```

Theo từng trạng thái, kèm thông báo Kubernetes thực sự in ra:

- **`Pending`**: scheduler không đặt được Pod. Events cho biết lý do, ví dụ `0/1 nodes are available: 1 Insufficient cpu. preemption: 0/1 nodes are available: 1 Preemption is not helpful for scheduling.` Request quá lớn so với mọi node, `nodeSelector` hoặc taint loại hết node, hoặc volume không gắn được vào nơi còn chỗ (trên EKS, volume EBS gắn với một AZ và báo `volume node affinity conflict`).
- **`ImagePullBackOff` / `ErrImagePull`**: `Failed to pull image "nginx:does-not-exist": rpc error: code = NotFound desc = failed to pull and unpack image …` (STATUS hiện `ErrImagePull` trước, rồi `ImagePullBackOff` trong lúc thời gian chờ thử lại tăng dần). Sai tên hoặc tag, registry private mà thiếu `imagePullSecrets`, node không tới được registry, hoặc chạm giới hạn pull của Docker Hub.
- **`CreateContainerConfigError`**: container còn chưa cấu hình được; `kubectl get pod … -o yaml` cho thấy `secret "web-secrets" not found`. Thiếu Secret, ConfigMap hoặc key được tham chiếu.
- **`CrashLoopBackOff`**: container khởi động rồi thoát; STATUS đổi qua lại giữa `Error` (hoặc `Completed`) và `CrashLoopBackOff` khi thời gian chờ restart tăng dần. Lý do gần như luôn nằm trong log: `kubectl logs <pod> --previous`. Nguyên nhân hay gặp là thiếu cấu hình, phụ thuộc chưa sẵn sàng lúc khởi động, hoặc lệnh chạy xong luôn thay vì chạy ở foreground.
- **`OOMKilled`**: container vượt memory limit; `lastState` hiện `OOMKilled` với mã thoát 137. Tăng limit nếu mức dùng là hợp lý, hoặc đi tìm chỗ rò rỉ.
- **`Running` nhưng READY `0/1`**: readiness probe thất bại, ví dụ `Readiness probe failed: HTTP probe failed with statuscode: 404` (sai đường dẫn) hoặc `connect: connection refused` (sai cổng, hoặc ứng dụng còn đang khởi động). Pod không nhận traffic cho tới khi qua được probe.
- **Kẹt ở `Terminating`**: thường do một finalizer đang chờ thứ gì đó (hay gặp là volume), hoặc node đã mất. Tìm hiểu lý do trước khi dùng tới `--force`.

Với Service không trả lời, kiểm xem nó có endpoint không:

```bash
kubectl describe svc web                                    # "Endpoints:" phải liệt kê IP của Pod
kubectl get endpointslices -l kubernetes.io/service-name=web
kubectl get pods -l app=web --show-labels                   # label của Pod có khớp selector không?
kubectl port-forward svc/web 8080:80                        # thử Service từ máy mình
```

Endpoint rỗng nghĩa là selector không khớp Pod nào, hoặc các Pod khớp chưa ready.

Muốn nhìn vào bên trong một Pod đang chạy, nhất là Pod dựng từ image tối giản không có shell, hãy gắn một **ephemeral debug container** dùng chung namespace tiến trình và mạng với nó:

```bash
kubectl debug -it <pod> --image=busybox:1.37 --target=web --profile=general -- sh
# bên trong: wget -qO- http://127.0.0.1:8080, nslookup web.default.svc.cluster.local, ps
```

Trong cluster, Service được phân giải thành `<service>.<namespace>.svc.cluster.local`, hoặc chỉ `<service>` nếu cùng namespace.

## NetworkPolicy

Mặc định, mọi Pod tới được mọi Pod khác trong cluster. NetworkPolicy giới hạn điều đó, nếu CNI của bạn thực thi chúng (Calico, Cilium, AWS VPC CNI khi bật network policy, và controller có sẵn của k3s thì có; Flannel thuần thì không):

```yaml
# Chặn mọi traffic đi vào các pod trong namespace này...
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: default-deny-ingress
spec:
  podSelector: {}
  policyTypes: [Ingress]
---
# ...rồi chỉ mở thứ cần thiết: ingress controller được gọi tới web ở cổng 8080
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
              kubernetes.io/metadata.name: kube-system # nơi ingress controller đang chạy
      ports:
        - port: 8080
```

Trong cụm thử nghiệm, một Pod ở namespace khác gọi được `web` trước khi có policy và bị chặn sau đó, trong khi traffic qua ingress controller vẫn tới nơi. Nếu giới hạn cả `Egress`, nhớ mở DNS (UDP và TCP 53 tới DNS của cluster), không thì chẳng phân giải được gì.

## kubectl dùng hằng ngày

```bash
kubectl config get-contexts                       # những cluster đang kết nối được
kubectl config use-context prod                   # đổi cluster (kiểm tra hai lần)
kubectl config set-context --current --namespace=shop
kubectl get deploy web -o yaml                    # toàn bộ object, kể cả status
kubectl explain deployment.spec.strategy          # tài liệu có sẵn cho mọi trường
kubectl top pods                                  # CPU và bộ nhớ (cần metrics-server)
kubectl auth can-i delete pods --as=system:serviceaccount:shop:web   # kiểm RBAC
```

Hãy hiện context và namespace hiện tại trên dấu nhắc shell, hoặc dùng `kubectx` và `kubens`. Chạy lệnh nhầm cluster là một trong những sai lầm nghiêm trọng dễ mắc nhất.

## Helm

Helm đóng gói một bộ manifest thành **chart** với các **value** tuỳ chỉnh được; mỗi lần cài là một **release** có các revision đánh số.

```bash
helm lint ./mychart
helm template myapp ./mychart -f values-prod.yaml          # render tại máy, xem lại YAML
helm upgrade --install myapp ./mychart -n shop --create-namespace \
  -f values-prod.yaml --wait --timeout 5m --rollback-on-failure
helm history myapp -n shop
helm rollback myapp 3 -n shop                              # quay về revision 3
helm get values myapp -n shop --all                        # giá trị đang thực sự được deploy
helm uninstall myapp -n shop
```

**Helm 4** (bản hiện hành từ cuối 2025) đã đổi tên vài cờ mà bạn sẽ gặp trong tài liệu và script cũ: `--atomic` giờ là `--rollback-on-failure`, `--force` giờ là `--force-replace`, và `--wait` nhận một chiến lược chờ (`--wait` không kèm giá trị nghĩa là `watcher`). Giữ file values trong git, mỗi môi trường một file, và xem output `helm template` (hoặc `helm diff`, một plugin) trước khi nâng cấp production.

## Những điểm riêng của EKS

- **IP của Pod lấy từ VPC.** AWS VPC CNI cấp cho mỗi Pod một địa chỉ thật trong VPC, nên subnet cho node EKS phải đủ chỗ cho mọi Pod, không chỉ cho node (xem [Thiết kế VPC](/vi/knowledge/vpc-design/)).
- **Quyền AWS cho Pod**: dùng EKS Pod Identity hoặc IAM Roles for Service Accounts (IRSA), để mỗi workload có role riêng. Đừng bao giờ dựa vào instance role của node để ứng dụng truy cập AWS.
- **Load balancer**: AWS Load Balancer Controller tạo ALB cho các Ingress và NLB cho `Service` loại `LoadBalancer`.
- **Volume EBS thuộc về một AZ.** Pod của StatefulSet có volume ở `ap-southeast-1a` chỉ chạy được trên node ở AZ đó; hãy giữ node group ở mọi AZ đang dùng, hoặc dùng EFS cho lưu trữ dùng chung giữa các AZ.
- **Nâng cấp**: control plane chỉ lên từng minor version một, và mỗi phiên bản Kubernetes được hỗ trợ chuẩn khoảng 14 tháng trên EKS. Kiểm các API bị deprecated trước mỗi lần nâng cấp.

## Đi xa hơn

- **Mở rộng**: Horizontal Pod Autoscaler (theo CPU, bộ nhớ hoặc metric tuỳ chỉnh), KEDA (theo độ dài hàng đợi và sự kiện), Cluster Autoscaler hoặc Karpenter cho node.
- **Tính sẵn sàng**: PodDisruptionBudget để drain node và nâng cấp không bao giờ hạ quá nhiều Pod cùng lúc; topology spread constraint để rải các bản sao qua nhiều AZ.
- **GitOps**: Argo CD hoặc Flux, để cluster bám theo những gì có trong git và thay đổi bằng tay bị hoàn tác.
- **Policy và bảo mật**: Pod Security Admission, Kyverno hoặc Gatekeeper, kiểm chữ ký image.
- **Native sidecar container** (init container có `restartPolicy: Always`) cho proxy và bộ gửi log cần khởi động trước và dừng sau ứng dụng. Muốn có lộ trình bài bản thì kỳ thi CKA thực hành và rất sát với việc xử lý sự cố hằng ngày.

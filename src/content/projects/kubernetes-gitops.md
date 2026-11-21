---
# GỢI Ý — sửa nội dung cho đúng kế hoạch của bạn rồi đặt draft: false để hiện trên site, hoặc xoá file.
title: Kubernetes from scratch with GitOps
status: planned
start: 2027-05-01
role: Solo
tags: [Kubernetes, kubeadm, Cilium, Argo CD, Prometheus, Loki]
summary: Bootstrap Kubernetes with kubeadm, manage everything through Git with Argo CD, and add metrics, logs and alerts.
todo:
  - { text: "Bootstrap an HA control plane with kubeadm", done: false }
  - { text: "CNI with Cilium; network policies", done: false }
  - { text: "GitOps with Argo CD, no manual kubectl apply", done: false }
  - { text: "Metrics and logs: Prometheus, Grafana, Loki", done: false }
  - { text: "Migrate one real service from Docker Compose", done: false }
draft: true
---

## Goal

Move from Docker on single hosts to a cluster I understand end to end and manage from Git.

---
# GỢI Ý — sửa nội dung cho đúng kế hoạch của bạn rồi đặt draft: false để hiện trên site, hoặc xoá file.
title: Distributed storage with Ceph
status: planned
start: 2027-03-01
role: Solo
tags: [Ceph, RBD, CephFS, S3, Prometheus, Grafana]
summary: Run a Ceph cluster on the homelab, benchmark it, and break it on purpose to see how it recovers.
todo:
  - { text: "Deploy Ceph with cephadm on the homelab nodes", done: false }
  - { text: "Expose RBD to VMs, CephFS and an S3-compatible gateway", done: false }
  - { text: "Benchmark with fio and rados bench; write up the numbers", done: false }
  - { text: "Failure drills: take down an OSD, then a node, then the network, and time the recovery", done: false }
  - { text: "Dashboards and alerts for cluster health", done: false }
draft: true
---

## Goal

Learn how replication, placement and recovery work in a real distributed storage system, instead of only using one from a cloud console.

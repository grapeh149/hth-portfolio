---
# GỢI Ý — sửa nội dung cho đúng kế hoạch của bạn rồi đặt draft: false để hiện trên site, hoặc xoá file.
title: Homelab private cloud
status: planned
start: 2027-01-01
role: Solo
tags: [Proxmox VE, KVM, Terraform, Ansible, VLAN]
summary: A small private cloud on a few mini PCs, with clustered hypervisors, separate networks and everything set up as code.
todo:
  - { text: "Pick hardware (3 nodes) and a managed switch", done: false }
  - { text: "Install a 3-node Proxmox VE cluster", done: false }
  - { text: "Plan VLANs and subnets: management, storage, workloads", done: false }
  - { text: "Provision VMs with Terraform", done: false }
  - { text: "Baseline configuration with Ansible (users, SSH, firewall, updates)", done: false }
  - { text: "Automated backups and a tested restore", done: false }
draft: true
---

## Goal

Get hands-on with what sits under the VPS and cloud instances I use at work: hypervisors, virtual networks, and what happens when a whole node dies.

## Plan

1. Cluster three nodes so a VM can live-migrate and survive one node going down.
2. Separate management, storage and workload traffic with VLANs.
3. Keep every VM and config in Git, so the whole lab can be rebuilt from scratch with one command.

---
title: Customer Segmentation (Customer360)
status: done
start: 2026-03-01
end: 2026-03-01
tags: [SQL, Power BI, DAX, RFM]
summary: Built a Customer360 dataset of about 770K customers from more than 1 million transactions, segmented them with RFM, IQR and the BCG matrix, and made Power BI dashboards on top.
repo: "https://github.com/grapeh149/customer360_rfm_analysis"
area: earlier
cover: ../../assets/projects/customer360-segmentation-dark.png
coverLight: ../../assets/projects/customer360-segmentation-light.png
coverAlt: "RFM segments on the BCG matrix: Champions 158K customers with 70K average spend, Loyal 212K and 60K, New 136K and 16K, Lost 262K and 17K."
---

## Problem

Transaction data tells you what was bought, not who your customers are. I wanted one view per customer and a useful way to group them.

## What I did

- Processed more than 1 million transaction records from OLTP tables with SQL (joins, subqueries, window functions) and aggregated them into OLAP datasets for Customer360 analysis and Power BI.
- Segmented customers with RFM (recency, frequency, monetary), the IQR method and the BCG matrix.
- Built interactive Power BI dashboards with DAX.

## Result

A Customer360 dataset covering about 770K customers served between June and August 2022, and dashboards showing how customers in each segment behave.

---
title: Sports Facility Management System
status: done
start: 2026-04-01
end: 2026-07-01
role: Team Leader / Project Manager
tags: [GitHub Actions, Docker, Azure App Service, Azure Container Registry, Azure SQL Server, Spring Boot, Java, JUnit 5]
summary: Booking, scheduling and customer management for a sports facility. A GitHub Actions pipeline tests the code, builds Docker images and deploys the frontend and backend to Azure.
repo: "https://github.com/grapeh149/testing_sport-facility-booking-system"
grade: 9.3/10
area: earlier
cover: ../../assets/projects/sports-facility-management-dark.png
coverLight: ../../assets/projects/sports-facility-management-light.png
coverAlt: "The app's landing page, and below it the GitHub Actions pipeline: JUnit 5 tests, docker build for frontend and backend, Azure Container Registry, then two App Services."
featured: true
order: 4
tagline: "Booking app with a GitHub Actions pipeline that tests, builds Docker images and deploys to Azure."
---

## Problem

A team course project with a fixed deadline. We wanted every change tested and deployed the same way each time instead of by hand.

## What I did

- Led the team as PM: split up the work, managed the repo and version control, and ran a progress meeting every week.
- Designed the relational schema on Azure SQL Server (entities, relationships, constraints) for bookings, schedules and customers.
- Set up a GitHub Actions workflow that runs the JUnit tests, builds Docker images for the frontend and backend, pushes them to Azure Container Registry and deploys them to two Azure App Service apps. Each job waits for the one before it, so a failing test stops the release.
- Logged GitHub Actions in to Azure with **OIDC**, so no client secret is stored in GitHub, and tagged every image with the **commit SHA** that App Service then deploys, so the running version always traces back to a commit.
- Wrote test cases for the core backend modules from the functional spec, plus the technical docs: architecture, database design, testing and features.

```plaintext
push
  │
  ▼
JUnit 5 tests
  │
  ▼
docker build (frontend + backend)
  │
  ▼
Azure Container Registry ──► Azure App Service × 2
```

## Booking flow

A booking moves through fixed statuses. The owner does not have to be online: every day at 00:01 a scheduled job confirms the bookings still waiting from earlier days.

![Booking flow. The customer picks a slot and the system checks it is free: PENDING_PAYMENT. Paying the deposit through VNPay moves it to PENDING_CONFIRM and notifies the owner. The owner or the 00:01 job moves it to CONFIRMED. The owner checks the customer in on the day: CHECKED_IN, and the customer can leave a review. The customer can cancel until check-in.](../../assets/projects/sports-flow-dark.png)
![Booking flow. The customer picks a slot and the system checks it is free: PENDING_PAYMENT. Paying the deposit through VNPay moves it to PENDING_CONFIRM and notifies the owner. The owner or the 00:01 job moves it to CONFIRMED. The owner checks the customer in on the day: CHECKED_IN, and the customer can leave a review. The customer can cancel until check-in.](../../assets/projects/sports-flow-light.png)

## Result

Final grade 9.3/10.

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
featured: true
---

## Problem

A team course project with a fixed deadline. We wanted every change tested and deployed the same way each time instead of by hand.

## What I did

- Led the team as PM: split up the work, managed the repo and version control, and ran a progress meeting every week.
- Designed the relational schema on Azure SQL Server (entities, relationships, constraints) for bookings, schedules and customers.
- Set up a GitHub Actions workflow that runs the JUnit tests, builds Docker images for the frontend and backend, pushes them to Azure Container Registry and deploys them to two Azure App Service apps.
- Wrote test cases for the core backend modules from the functional spec, plus the technical docs: architecture, database design, testing and features.

```text
push ──► JUnit 5 tests ──► docker build (frontend + backend) ──► Azure Container Registry
                                                                    │
                                     Azure App Service × 2  ◄───────┘
```

## Result

Final grade 9.3/10.

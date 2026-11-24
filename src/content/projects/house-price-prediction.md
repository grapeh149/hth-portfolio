---
title: House Price Prediction in HCMC
status: done
start: 2025-03-01
end: 2025-05-01
role: Team Leader
tags: [AWS EC2, Python, Selenium, Scikit-learn, Pandas, Google Sheets]
summary: Scraped 100,000+ listings from Nha Tot, trained a model that tells whether a house in Ho Chi Minh City is in the high or low price range, and put it online as a web app on AWS EC2.
repo: "https://github.com/grapeh149/house-price-classification"
area: earlier
cover: ../../assets/projects/house-price-prediction-dark.png
coverLight: ../../assets/projects/house-price-prediction-light.png
coverAlt: "Confusion matrix for the high, low and average price classes on 7,932 test listings: 79% accuracy, F1 of 0.84, 0.82 and 0.71."
---

## Problem

Predict the price range of a house in Ho Chi Minh City from its features, using real listings instead of a sample dataset.

## What I did

- Scraped more than 100,000 listings from Nha Tot with Selenium and Python.
- Cleaned the data in Pandas and Google Sheets, and engineered features to improve the model.
- Trained a Scikit-learn classifier on location, size, amenities and other features.
- Deployed it as a web app on AWS EC2 so people could try predictions in real time.

## Result

79% accuracy overall, with an F1 of 0.84 for the high-price class and 0.82 for the low-price class. I was the team leader.

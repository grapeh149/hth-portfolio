---
title: House Price Prediction in HCMC
status: done
start: 2025-03-01
end: 2025-05-01
role: Team Leader
tags: [AWS EC2, Python, Selenium, Pandas, Google Sheets, TensorFlow, Scikit-learn, Flask]
summary: "Scraped 100,000+ listings from Nha Tot, kept about 31,700 after cleaning, and built a two-step model for houses in Ho Chi Minh City: a neural network picks the price level, then a linear regression estimates the price. Deployed as a web app on AWS EC2."
repo: "https://github.com/grapeh149/house-price-classification"
area: earlier
cover: ../../assets/projects/house-price-prediction-dark.png
coverLight: ../../assets/projects/house-price-prediction-light.png
coverAlt: "Confusion matrix for the high, low and average price classes on 7,932 test listings: 79% accuracy, F1 of 0.84, 0.82 and 0.71."
---

## Problem

Predict the price of a house in Ho Chi Minh City from its features, using real listings instead of a sample dataset. Real listings are messy: sellers leave fields blank, type in unrealistic sizes or prices, and post the same house many times.

## What I did

- Scraped more than 100,000 listings from Nha Tot with Selenium and Python.
- Cleaned them in Pandas and Google Sheets: turned prices and sizes into numbers, recalculated the area from width × length, and split each address into street, ward and district. **31,727 listings** were good enough to train on.
- Labelled each listing low, average or high. The three classes are balanced, 33–34% each.
- **Step 1, classify the price level (TensorFlow/Keras).** A feed-forward neural network picks low, average or high from 11 fields: house type, area, width, length, bedrooms, bathrooms, floors, legal status, street, ward and district.
- **Step 2, estimate the price (Scikit-learn).** A linear regression is fitted only on listings in the same district and at the level from step 1, so it compares a house with similar ones instead of the whole city. Scikit-learn also does the scaling, label encoding, train/test split and metrics.
- Deployed both as a Flask web app on AWS EC2. It shows the estimated price, the price level, and the price range of that level in the district.

## From 100,000 listings to 31,727

About two thirds of the raw data was unusable. Binh Tan district, for example:

| Step | Listings left |
|---|---|
| Scraped | 11,836 |
| Drop listings with missing fields | 7,176 |
| Keep addresses with a readable street that is on the district's list | 6,128 |
| Drop villas (too few to learn from) and price, width, length or floor outliers (beyond 5 × IQR) | 5,520 |
| Drop duplicates | 3,410 |

Duplicates alone removed 2,110 of the remaining 5,520 listings. Left in, the same house could land in both the training and the test set and make the accuracy look better than it is.

## Result

The classifier reaches **79% accuracy** on 7,932 test listings (25% of the data), with an F1 of 0.84 for the high class, 0.82 for low and 0.71 for average. It rarely mistakes a cheap house for an expensive one or the other way round: 140 of its 1,650 errors. The rest involve the average class, which sits between the other two. I was the team leader.

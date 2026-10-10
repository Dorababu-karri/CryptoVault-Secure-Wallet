# CryptoVault: Simple Project Overview

This document explains what CryptoVault is and how it is built, without using any complex technical jargon or confusing code terms.

---

## 🎯 What is CryptoVault?

CryptoVault is being built as a platform where people can trade cryptocurrencies. 

However, it has one massive, very important rule: **It is "Non-Custodial."** 
This means we do **not** hold our users' money or their secret passwords. Users keep total control of their own funds in their own personal crypto wallets. If our platform ever gets hacked, the hackers cannot steal the users' money because we don't have the keys to unlock it.

---

## 🧩 How the Project is Split Up

To keep things organized and secure, we have split the project into three distinct pieces that talk to each other. You can think of it like a restaurant.

### 1. The Website (The Dining Room)
*(Located in the main folder)*

This is what the user actually sees on their screen. It's the buttons, the text, and the layout. Its only job is to look good, display information, and send the user's requests to the kitchen. It has no memory of its own and doesn't do any heavy lifting.

### 2. The Backend Server (The Kitchen)
*(Located in the `server/` folder)*

When a user clicks a button on the website, a message is sent to the Backend Server. This is the "brain" of the operation. It checks if the request is valid, applies the rules of the business, and decides what to do next. It runs constantly in the background, waiting to serve requests.

### 3. The Database (The Filing Cabinet)
*(Located in the Cloud)*

The backend server doesn't have a long-term memory. If it turns off, it forgets everything. So, whenever it needs to remember something permanently (like exactly when a user joined), it writes it down and puts it in the Database. We are using a highly secure, cloud-based filing cabinet (Neon PostgreSQL) so our data is safely backed up on the internet.

---

## 🛡️ The Golden Security Rule

Because we are non-custodial, our Database (Filing Cabinet) must **never** contain:
* Passwords
* Secret phrases (Mnemonics)
* Private wallet keys

We only store public, safe information—like a unique ID number for the user, and the time they first visited the site. The dangerous, secret stuff stays entirely on the user's own computer!

# Coding Judge

A local online judge for Python solutions with a live leaderboard.

## Features
- Signup and login with hashed passwords
- Three practice problems
- Runs submitted code in a restricted Docker container
- Checks output against test cases, with a time limit
- Live leaderboard using Socket.IO

## Tech Stack
Node.js, Express, Socket.IO, MySQL, Docker, HTML, CSS, JavaScript

## How to Run
1. Install Node.js, MySQL and Docker, then start MySQL and Docker.
2. Rename `env.example` to `.env` and add your MySQL password.
3. Run `docker pull python:3.12-alpine`
4. Run `npm install`
5. Run `npm start`
6. Open http://localhost:4000

## Note
For local use only. It needs more security hardening before public deployment.

## Status
Built with AI assistance. Local testing in progress.

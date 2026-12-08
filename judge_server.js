require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { spawn, execFile } = require('child_process');
const crypto = require('crypto');
const connect = require('./db');
const auth = require('./auth');

const problems = {
  sum: {
    title: 'Read two integers on one line and print their sum',
    tests: [{ input: '2 3\n', output: '5' }, { input: '-4 10\n', output: '6' }],
  },
  max: {
    title: 'Read integers on one line and print the largest',
    tests: [{ input: '1 9 3\n', output: '9' }, { input: '-5 -2 -8\n', output: '-2' }],
  },
  reverse: {
    title: 'Read a word and print it reversed',
    tests: [{ input: 'hello\n', output: 'olleh' }, { input: 'abc\n', output: 'cba' }],
  },
};

// Runs submitted Python inside a locked-down, throwaway Docker container
function run(code, input) {
  return new Promise((resolve) => {
    const name = 'judge-' + crypto.randomUUID();
    const child = spawn('docker', [
      'run', '--rm', '-i', '--name', name,
      '--network', 'none', '--memory', '128m', '--memory-swap', '128m',
      '--cpus', '0.5', '--pids-limit', '64', '--read-only',
      '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
      '--user', '65534:65534',
      'python:3.12-alpine', 'python', '-c', code,
    ]);

    let output = '';
    let verdict = null;
    const stop = (reason) => {
      verdict = verdict || reason;
      execFile('docker', ['kill', name], () => {});
    };
    const timer = setTimeout(() => stop('Time Limit Exceeded'), 5000);

    child.stdout.on('data', (data) => {
      if (output.length < 10000) output += data;
      else stop('Output Limit Exceeded');
    });
    child.stderr.resume();
    child.stdin.on('error', () => {});
    child.stdin.end(input);

    child.on('error', () => {
      clearTimeout(timer);
      resolve({ verdict: 'Judge Error', output: '' });
    });
    child.on('close', (status) => {
      clearTimeout(timer);
      if (!verdict && status !== 0) verdict = status === 125 ? 'Judge Error' : 'Runtime Error';
      resolve({ verdict, output: output.trim() });
    });
  });
}

const USERS = `CREATE TABLE IF NOT EXISTS users (id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(100) NOT NULL,
  email VARCHAR(150) NOT NULL UNIQUE, password_hash VARCHAR(255) NOT NULL)`;
const SUBMISSIONS = `CREATE TABLE IF NOT EXISTS submissions (id INT AUTO_INCREMENT PRIMARY KEY, user_id INT NOT NULL,
  problem_id VARCHAR(40) NOT NULL, verdict VARCHAR(40) NOT NULL, FOREIGN KEY (user_id) REFERENCES users(id))`;

(async () => {
  const db = await connect('judge_app', [USERS, SUBMISSIONS]);
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server);
  app.use(express.json({ limit: '20kb' }));
  app.use(express.static('public'));
  const { required } = auth(app, db);
  const busy = new Set(); // one running submission per user, four in total

  const leaderboard = async () => (await db.query(
    `SELECT u.name, COUNT(DISTINCT s.problem_id) AS solved FROM users u
     JOIN submissions s ON s.user_id = u.id AND s.verdict = 'Accepted'
     GROUP BY u.id, u.name ORDER BY solved DESC, u.name LIMIT 20`))[0];

  app.get('/api/problems', (req, res) =>
    res.json(Object.entries(problems).map(([id, p]) => ({ id, title: p.title }))));
  app.get('/api/leaderboard', (req, res, next) => leaderboard().then((rows) => res.json(rows)).catch(next));

  app.post('/api/submit', required, async (req, res, next) => {
    const { problemId, code } = req.body || {};
    if (!Object.hasOwn(problems, problemId) || typeof code !== 'string' || code.length > 10000)
      return res.status(400).json({ error: 'Invalid submission' });
    if (busy.has(req.user.id) || busy.size >= 4) return res.status(429).json({ error: 'Judge is busy, try again' });
    busy.add(req.user.id);
    try {
      let verdict = 'Accepted';
      for (const test of problems[problemId].tests) {
        const result = await run(code, test.input);
        if (result.verdict) { verdict = result.verdict; break; }
        if (result.output !== test.output) { verdict = 'Wrong Answer'; break; }
      }
      await db.execute('INSERT INTO submissions (user_id, problem_id, verdict) VALUES (?, ?, ?)',
        [req.user.id, problemId, verdict]);
      io.emit('leaderboard', await leaderboard());
      res.json({ verdict });
    } catch (err) {
      next(err);
    } finally {
      busy.delete(req.user.id);
    }
  });

  app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: 'Server error' }); });
  // Local use only: do not expose this to the internet without more hardening
  server.listen(4000, '127.0.0.1', () => console.log('Open http://localhost:4000'));
})().catch((err) => { console.error(err); process.exit(1); });

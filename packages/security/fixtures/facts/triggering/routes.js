const express = require('express');
const child_process = require('child_process');
const DOMPurify = require('dompurify');
const app = express();
const router = express.Router();

// ruleid: bpm-fact-auth-express
app.use(passport.initialize());

// ruleid: bpm-fact-route-express
app.get('/users/:id', async (req, res) => {
  // ruleid: bpm-fact-sink-sql-js
  const rows = await db.query('SELECT * FROM users WHERE id = ' + req.params.id);
  res.json(rows);
});

// ruleid: bpm-fact-route-express
// ruleid: bpm-fact-auth-express
router.post('/admin/reset', requireAuth, (req, res) => {
  // ruleid: bpm-fact-sink-cmd-js
  child_process.exec('reset ' + req.body.name);
  // ruleid: bpm-fact-sanitizer-js
  res.send(DOMPurify.sanitize(req.body.note));
});

module.exports = { app, router };

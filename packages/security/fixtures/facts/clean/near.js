// Near-misses: calls that look like routes, guards, sinks and sanitizers but are not.
const cache = new Map();
cache.get('/users/:id');
const list = [];
list.query = () => [];
const results = list.query('x');
app.use(express.json());
function render(s) {
  return s.replace(/</g, '&lt;');
}
module.exports = { render, results };

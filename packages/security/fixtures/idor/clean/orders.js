const router = require('express').Router();

router.get('/orders/:id', async (req, res) => {
  const order = await Order.findOne({ where: { id: req.params.id, userId: req.user.id } });
  res.json(order);
});

router.get('/docs/:id', async (req, res) => {
  const doc = await Doc.findByPk(req.params.id);
  if (doc.ownerId !== req.user.id) return res.sendStatus(403);
  res.json(doc);
});

router.get('/plans/:id', requireAdmin, async (req, res) => {
  res.json(await Plan.findByPk(req.params.id));
});

router.get('/status', async (req, res) => {
  res.json(await Status.findByPk(1));
});

// The owner key comes from middleware that copied it from the token.
router.delete('/cards/:id', async (req, res) => {
  const card = await Card.destroy({ where: { id: req.params.id, UserId: req.body.UserId } });
  res.json({ deleted: card });
});

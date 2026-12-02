const router = require('express').Router();

router.get('/orders/:id', async (req, res) => {
  // ruleid: bpm-idor-express
  const order = await Order.findByPk(req.params.id);
  res.json(order);
});

module.exports = function retrieveBasket() {
  return (req, res, next) => {
    const id = req.params.id;
    // ruleid: bpm-idor-express
    BasketModel.findOne({ where: { id } }).then((b) => res.json(b));
  };
};

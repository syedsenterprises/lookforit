const { makeRouter } = require("./_routes/_dispatch");
module.exports = makeRouter({
  board: require("./_routes/board"),
  product: require("./_routes/product"),
  qa: require("./_routes/qa"),
});

const { makeRouter } = require("./_routes/_dispatch");
module.exports = makeRouter({
  submit: require("./_routes/submit"),
  status: require("./_routes/status"),
  "verify-badge": require("./_routes/verify-badge"),
});

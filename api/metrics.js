const { makeRouter } = require("./_routes/_dispatch");
module.exports = makeRouter({
  analytics: require("./_routes/analytics"),
  track: require("./_routes/track"),
});

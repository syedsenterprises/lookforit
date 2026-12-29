const { makeRouter } = require("./_routes/_dispatch");
module.exports = makeRouter({
  profile: require("./_routes/profile"),
  my: require("./_routes/my"),
  notifications: require("./_routes/notifications"),
  follow: require("./_routes/follow"),
});

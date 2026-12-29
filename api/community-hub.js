const { makeRouter } = require("./_routes/_dispatch");
module.exports = makeRouter({
  community: require("./_routes/community"),
  posts: require("./_routes/posts"),
});

const session = require("express-session");
const SessionRecord = require("../models/Session");

class MongoSessionStore extends session.Store {
  constructor({ ttlMs }) {
    super();
    this.ttlMs = ttlMs;
  }

  get(sessionId, callback) {
    SessionRecord.findById(sessionId).lean().exec().then(async record => {
      if (!record) return callback(null, null);
      if (record.expiresAt <= new Date()) {
        await SessionRecord.deleteOne({ _id: sessionId });
        return callback(null, null);
      }
      callback(null, record.session);
    }).catch(callback);
  }

  set(sessionId, sessionData, callback = () => {}) {
    const expiresAt = cookieExpiry(sessionData, this.ttlMs);
    SessionRecord.updateOne(
      { _id: sessionId },
      { $set: { session: sessionData, expiresAt } },
      { upsert: true, runValidators: true }
    ).exec().then(() => callback(null)).catch(callback);
  }

  touch(sessionId, sessionData, callback = () => {}) {
    const expiresAt = cookieExpiry(sessionData, this.ttlMs);
    SessionRecord.updateOne({ _id: sessionId }, { $set: { expiresAt } })
      .exec().then(() => callback(null)).catch(callback);
  }

  destroy(sessionId, callback = () => {}) {
    SessionRecord.deleteOne({ _id: sessionId }).exec()
      .then(() => callback(null)).catch(callback);
  }
}

function cookieExpiry(sessionData, fallbackTtl) {
  const cookieExpires = sessionData && sessionData.cookie && sessionData.cookie.expires;
  if (cookieExpires) {
    const date = new Date(cookieExpires);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return new Date(Date.now() + fallbackTtl);
}

module.exports = { MongoSessionStore };

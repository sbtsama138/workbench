/**
 * 通信总线（Bus）
 * ---------------------------------------------------------------
 * 全应用唯一的模块间通信通道。模块之间不直接引用，只发消息。
 *
 * 硬性约束：
 * 1. 任何一个订阅者抛错，都被就地捕获，不影响同主题的其他订阅者。
 * 2. 主题采用 `域:动作` 命名（如 `project:stage:added`），可用 `域:*` 通配。
 * 3. 所有订阅归属 owner（模块 id），模块卸载时按 owner 批量解绑。
 */
(function (root) {
  'use strict';

  const WB = (root.Workbench = root.Workbench || {});

  const exact = new Map();   // 'project:changed' -> Set(entry)
  const wild = new Map();    // 'project:'       -> Set(entry)
  const byOwner = new Map(); // 'home'           -> Set(entry)

  let errorSink = function (err, info) {
    console.error('[bus] 订阅者异常 @' + info.topic, err);
  };

  const metrics = { emitted: 0, delivered: 0, failed: 0, subscribed: 0 };
  let seq = 0;

  function splitPattern(pattern) {
    const p = String(pattern);
    return p.endsWith('*') ? { prefix: p.slice(0, -1), wild: true } : { prefix: p, wild: false };
  }

  function addEntry(pattern, fn, owner, once) {
    if (typeof fn !== 'function') throw new TypeError('总线订阅必须传入函数');
    const { prefix, wild: isWild } = splitPattern(pattern);
    const entry = { pattern, prefix, fn, owner: owner || null, once: !!once };
    const table = isWild ? wild : exact;
    if (!table.has(prefix)) table.set(prefix, new Set());
    table.get(prefix).add(entry);
    if (entry.owner) {
      if (!byOwner.has(entry.owner)) byOwner.set(entry.owner, new Set());
      byOwner.get(entry.owner).add(entry);
    }
    metrics.subscribed++;
    return entry;
  }

  function removeEntry(entry) {
    const table = entry.prefix && wild.has(entry.prefix) && wild.get(entry.prefix).has(entry) ? wild : exact;
    const set = table.get(entry.prefix);
    if (set && set.delete(entry)) {
      if (set.size === 0) table.delete(entry.prefix);
      metrics.subscribed--;
    }
    if (entry.owner) {
      const os = byOwner.get(entry.owner);
      if (os) {
        os.delete(entry);
        if (os.size === 0) byOwner.delete(entry.owner);
      }
    }
  }

  function collect(topic) {
    const out = [];
    const set = exact.get(topic);
    if (set) set.forEach((e) => out.push(e));
    wild.forEach((ws, prefix) => {
      if (prefix === '' || topic.startsWith(prefix)) ws.forEach((e) => out.push(e));
    });
    return out;
  }

  const bus = {
    /** 订阅主题。返回取消订阅函数。 */
    on(pattern, fn, opts) {
      const entry = addEntry(pattern, fn, opts && opts.owner, false);
      return function off() {
        removeEntry(entry);
      };
    },

    /** 只接收一次。 */
    once(pattern, fn, opts) {
      addEntry(pattern, fn, opts && opts.owner, true);
    },

    off(pattern, fn) {
      const { prefix, wild: isWild } = splitPattern(pattern);
      const table = isWild ? wild : exact;
      const set = table.get(prefix);
      if (!set) return;
      set.forEach((e) => {
        if (e.fn === fn) removeEntry(e);
      });
    },

    /** 模块卸载时调用：清空该 owner 的全部订阅，防止残留回调。 */
    clearOwner(owner) {
      const set = byOwner.get(owner);
      if (!set) return 0;
      const n = set.size;
      Array.from(set).forEach(removeEntry);
      return n;
    },

    /**
     * 广播消息。
     * @returns 成功送达的订阅者数量
     */
    emit(topic, payload) {
      const t = String(topic);
      metrics.emitted++;
      const targets = collect(t);
      if (!targets.length) return 0;
      for (const e of targets) {
        try {
          e.fn(payload, t);
          metrics.delivered++;
        } catch (err) {
          metrics.failed++;
          try {
            errorSink(err, { topic: t, owner: e.owner });
          } catch (_) {
            /* 错误处理本身失败时静默，绝不让总线崩 */
          }
        }
        if (e.once) removeEntry(e);
      }
      return targets.length;
    },

    /**
     * 请求/响应。由提供方模块用 respond() 回复。
     * 无提供方时按超时处理，不会阻塞总线。
     */
    request(topic, data, opts) {
      const timeout = (opts && opts.timeout) || 5000;
      const id = 'q' + ++seq;
      const replyTopic = topic + '::reply';
      return new Promise((resolve, reject) => {
        const handler = (msg) => {
          if (!msg || msg.__q !== id) return;
          cleanup();
          if (msg.error) reject(new Error(msg.error));
          else resolve(msg.data);
        };
        const timer = setTimeout(() => {
          cleanup();
          reject(new Error('总线请求超时: ' + topic));
        }, timeout);
        function cleanup() {
          clearTimeout(timer);
          bus.off(replyTopic, handler);
        }
        bus.on(replyTopic, handler);
        bus.emit(topic, { __q: id, data });
      });
    },

    /** 提供方回复某个请求。 */
    respond(topic, requestMsg, data) {
      bus.emit(topic + '::reply', { __q: requestMsg && requestMsg.__q, data });
    },

    /** 提供方回复错误。 */
    respondError(topic, requestMsg, message) {
      bus.emit(topic + '::reply', { __q: requestMsg && requestMsg.__q, error: String(message) });
    },

    setErrorSink(fn) {
      if (typeof fn === 'function') errorSink = fn;
    },

    metrics() {
      return { ...metrics };
    },
  };

  WB.bus = bus;
})(window);

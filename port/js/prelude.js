// prelude.js -- Browser, Web API & ES2024+ surface for real libnoname/noname on QuickJS-ng (PS Vita 960x544).
(function (g) {
	'use strict';

	// --- ES2024+ Polyfills ------------------------------------------------------
	if (typeof Promise.withResolvers !== 'function') {
		Promise.withResolvers = function () {
			var resolve, reject;
			var promise = new Promise(function (res, rej) { resolve = res; reject = rej; });
			return { promise: promise, resolve: resolve, reject: reject };
		};
	}
	if (typeof Object.groupBy !== 'function') {
		Object.groupBy = function (items, cb) {
			var out = Object.create(null);
			var i = 0;
			for (var item of items) {
				var k = cb(item, i++);
				if (!out[k]) out[k] = [];
				out[k].push(item);
			}
			return out;
		};
	}
	if (typeof Map.groupBy !== 'function') {
		Map.groupBy = function (items, cb) {
			var out = new Map();
			var i = 0;
			for (var item of items) {
				var k = cb(item, i++);
				var arr = out.get(k);
				if (!arr) { arr = []; out.set(k, arr); }
				arr.push(item);
			}
			return out;
		};
	}
	if (typeof g.queueMicrotask !== 'function') {
		g.queueMicrotask = function (fn) { Promise.resolve().then(fn); };
	}
	if (typeof g.structuredClone !== 'function') {
		var _cloneRec = function (v, seen) {
			if (v === null || typeof v !== 'object') return v;
			if (seen.has(v)) return seen.get(v);
			if (v instanceof Date) return new Date(v.getTime());
			if (v instanceof RegExp) return new RegExp(v.source, v.flags);
			if (v instanceof ArrayBuffer) {
				var abCopy = v.slice(0);
				seen.set(v, abCopy);
				return abCopy;
			}
			if (ArrayBuffer.isView && ArrayBuffer.isView(v)) {
				var bufCopy = _cloneRec(v.buffer, seen);
				var viewCopy = new v.constructor(bufCopy, v.byteOffset, v.length !== undefined ? v.length : v.byteLength);
				seen.set(v, viewCopy);
				return viewCopy;
			}
			if (v instanceof Map) {
				var mOut = new Map();
				seen.set(v, mOut);
				v.forEach(function (val, key) { mOut.set(_cloneRec(key, seen), _cloneRec(val, seen)); });
				return mOut;
			}
			if (v instanceof Set) {
				var sOut = new Set();
				seen.set(v, sOut);
				v.forEach(function (val) { sOut.add(_cloneRec(val, seen)); });
				return sOut;
			}
			if (Array.isArray(v)) {
				var aOut = new Array(v.length);
				seen.set(v, aOut);
				for (var i = 0; i < v.length; i++) aOut[i] = _cloneRec(v[i], seen);
				return aOut;
			}
			var out = {};
			seen.set(v, out);
			for (var k in v) if (Object.prototype.hasOwnProperty.call(v, k)) out[k] = _cloneRec(v[k], seen);
			return out;
		};
		g.structuredClone = function (v) { return _cloneRec(v, new Map()); };
	}

	// --- console ----------------------------------------------------------------
	function fmtArg(a) {
		if (a instanceof Error) return (a.name || 'Error') + ': ' + a.message + (a.stack ? '\n' + a.stack : '');
		if (typeof a === 'object' && a !== null) {
			try { return JSON.stringify(a); } catch (e) { return String(a); }
		}
		return String(a);
	}
	var seenWarns = Object.create(null);
	var seenWarnCnt = 0;
	g.console = {
		log: function () {
			var s = '';
			for (var i = 0; i < arguments.length; i++) s += (i ? ' ' : '') + fmtArg(arguments[i]);
			__nn.log(s);
		},
		warn: function () {
			var s = '[WARN] ';
			for (var i = 0; i < arguments.length; i++) s += (i ? ' ' : '') + fmtArg(arguments[i]);
			if (seenWarns[s]) return;
			if (seenWarnCnt < 256) { seenWarns[s] = 1; seenWarnCnt++; }
			__nn.log(s);
		},
		error: function () {
			var s = '[ERR] ';
			for (var i = 0; i < arguments.length; i++) s += (i ? ' ' : '') + fmtArg(arguments[i]);
			__nn.log(s);
		},
		info: function () { g.console.log.apply(g.console, arguments); },
		debug: function () {},
		trace: function () {},
		group: function () {},
		groupCollapsed: function () {},
		groupEnd: function () {},
		time: function () {},
		timeEnd: function () {},
		assert: function (c) { if (!c) g.console.error.apply(g.console, Array.prototype.slice.call(arguments, 1)); }
	};

	// --- UTF-8 TextEncoder / TextDecoder (zero boxed-array OOM) -----------------
	function TextEncoder() {}
	TextEncoder.prototype.encode = function (str) {
		var s = String(str === undefined ? '' : str);
		var n = s.length;
		var out = new Uint8Array(n * 3 + 4);
		var p = 0;
		for (var i = 0; i < n; i++) {
			var c = s.charCodeAt(i);
			if (c < 0x80) {
				out[p++] = c;
			} else if (c < 0x800) {
				out[p++] = 0xc0 | (c >> 6);
				out[p++] = 0x80 | (c & 0x3f);
			} else if (c >= 0xd800 && c <= 0xdbff && i + 1 < n) {
				var c2 = s.charCodeAt(++i);
				var cp = 0x10000 + (((c - 0xd800) << 10) | (c2 - 0xdc00));
				out[p++] = 0xf0 | (cp >> 18);
				out[p++] = 0x80 | ((cp >> 12) & 0x3f);
				out[p++] = 0x80 | ((cp >> 6) & 0x3f);
				out[p++] = 0x80 | (cp & 0x3f);
			} else {
				out[p++] = 0xe0 | (c >> 12);
				out[p++] = 0x80 | ((c >> 6) & 0x3f);
				out[p++] = 0x80 | (c & 0x3f);
			}
		}
		return out.slice(0, p);
	};
	g.TextEncoder = TextEncoder;

	function TextDecoder() {}
	TextDecoder.prototype.decode = function (input) {
		if (!input) return '';
		var bytes = input instanceof Uint8Array ? input :
		            (input.buffer ? new Uint8Array(input.buffer, input.byteOffset || 0, input.byteLength) : new Uint8Array(input));
		var chunks = [];
		var cur = '';
		var i = 0, len = bytes.length;
		while (i < len) {
			var b0 = bytes[i++];
			if (b0 < 0x80) {
				cur += String.fromCharCode(b0);
			} else if ((b0 & 0xe0) === 0xc0 && i < len) {
				cur += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[i++] & 0x3f));
			} else if ((b0 & 0xf0) === 0xe0 && i + 1 < len) {
				cur += String.fromCharCode(((b0 & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f));
			} else if ((b0 & 0xf8) === 0xf0 && i + 2 < len) {
				var cp = (((b0 & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f)) - 0x10000;
				cur += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
			} else {
				cur += '\ufffd';
			}
			if (cur.length >= 4096) { chunks.push(cur); cur = ''; }
		}
		if (cur.length) chunks.push(cur);
		return chunks.join('');
	};
	g.TextDecoder = TextDecoder;

	// --- Base64 atob / btoa -----------------------------------------------------
	var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
	g.btoa = function (str) {
		var s = String(str), out = '';
		for (var i = 0; i < s.length; i += 3) {
			var a = s.charCodeAt(i), b = i + 1 < s.length ? s.charCodeAt(i + 1) : 0, c = i + 2 < s.length ? s.charCodeAt(i + 2) : 0;
			var n = (a << 16) | (b << 8) | c;
			out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] +
			       (i + 1 < s.length ? B64[(n >> 6) & 63] : '=') +
			       (i + 2 < s.length ? B64[n & 63] : '=');
		}
		return out;
	};
	g.atob = function (str) {
		var s = String(str).replace(/[\s=]+/g, ''), out = '';
		for (var i = 0; i < s.length; i += 4) {
			var n = (B64.indexOf(s[i]) << 18) | (B64.indexOf(s[i + 1]) << 12) |
			        ((i + 2 < s.length ? B64.indexOf(s[i + 2]) : 0) << 6) |
			        (i + 3 < s.length ? B64.indexOf(s[i + 3]) : 0);
			out += String.fromCharCode((n >> 16) & 255);
			if (i + 2 < s.length) out += String.fromCharCode((n >> 8) & 255);
			if (i + 3 < s.length) out += String.fromCharCode(n & 255);
		}
		return out;
	};

	// --- URL & URLSearchParams --------------------------------------------------
	function URLSearchParams(init) {
		this._entries = [];
		if (typeof init === 'string') {
			var s = init[0] === '?' ? init.slice(1) : init;
			if (s) {
				var parts = s.split('&');
				for (var i = 0; i < parts.length; i++) {
					var eq = parts[i].indexOf('=');
					var k = eq >= 0 ? parts[i].slice(0, eq) : parts[i];
					var v = eq >= 0 ? parts[i].slice(eq + 1) : '';
					this._entries.push([decodeURIComponent(k.replace(/\+/g, ' ')), decodeURIComponent(v.replace(/\+/g, ' '))]);
				}
			}
		} else if (init && typeof init === 'object') {
			for (var key in init) if (Object.prototype.hasOwnProperty.call(init, key)) this._entries.push([key, String(init[key])]);
		}
	}
	URLSearchParams.prototype.get = function (k) {
		for (var i = 0; i < this._entries.length; i++) if (this._entries[i][0] === k) return this._entries[i][1];
		return null;
	};
	URLSearchParams.prototype.set = function (k, v) {
		this.delete(k); this._entries.push([String(k), String(v)]);
	};
	URLSearchParams.prototype.append = function (k, v) { this._entries.push([String(k), String(v)]); };
	URLSearchParams.prototype.delete = function (k) {
		this._entries = this._entries.filter(function (e) { return e[0] !== k; });
	};
	URLSearchParams.prototype.has = function (k) { return this.get(k) !== null; };
	URLSearchParams.prototype.toString = function () {
		return this._entries.map(function (e) { return encodeURIComponent(e[0]) + '=' + encodeURIComponent(e[1]); }).join('&');
	};
	g.URLSearchParams = URLSearchParams;

	function resolvePathname(basePath, relPath) {
		var trailing = relPath.endsWith('/') || relPath === '.' || relPath === '..' || relPath.endsWith('/.') || relPath.endsWith('/..');
		var raw = relPath[0] === '/' ? relPath : (basePath.slice(0, basePath.lastIndexOf('/') + 1) + relPath);
		var segs = raw.split('/');
		var out = [];
		for (var i = 0; i < segs.length; i++) {
			var seg = segs[i];
			if (!seg || seg === '.') continue;
			if (seg === '..') { if (out.length) out.pop(); }
			else out.push(seg);
		}
		return '/' + out.join('/') + (trailing && out.length ? '/' : '');
	}

	function parseUrlInto(target, url, base) {
		var raw = String(url === undefined ? '' : url).trim();
		var m = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/.exec(raw);
		if (m) {
			target._opaque = null;
			target._protocol = m[1].toLowerCase() + ':';
			var hostStr = m[2];
			var colon = hostStr.lastIndexOf(':');
			if (colon >= 0 && hostStr.indexOf(']') < colon) {
				target._hostname = hostStr.slice(0, colon);
				target._port = hostStr.slice(colon + 1);
			} else {
				target._hostname = hostStr;
				target._port = '';
			}
			target._pathname = m[3] || '/';
			target._search = m[4] || '';
			target._hash = m[5] || '';
		} else {
			var om = /^([a-zA-Z][a-zA-Z0-9+.-]*):(.*)$/.exec(raw);
			if (om) {
				target._protocol = om[1].toLowerCase() + ':';
				target._opaque = om[2];
				target._hostname = '';
				target._port = '';
				target._pathname = om[2];
				target._search = '';
				target._hash = '';
			} else {
				if (base === undefined) {
					throw new TypeError('Invalid URL: ' + raw);
				}
				var b = base instanceof URL ? base : new URL(base);
				if (b._opaque !== null) {
					throw new TypeError('Cannot resolve relative URL against opaque base: ' + b.href);
				}
				target._opaque = null;
				target._protocol = b._protocol;
				target._hostname = b._hostname;
				target._port = b._port;
				var hashIdx = raw.indexOf('#');
				var hash = hashIdx >= 0 ? raw.slice(hashIdx) : '';
				var beforeHash = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
				var qIdx = beforeHash.indexOf('?');
				var search = qIdx >= 0 ? beforeHash.slice(qIdx) : '';
				var pathPart = qIdx >= 0 ? beforeHash.slice(0, qIdx) : beforeHash;
				target._pathname = pathPart ? resolvePathname(b._pathname, pathPart) : b._pathname;
				target._search = search;
				target._hash = hash;
			}
		}
		target.searchParams = new URLSearchParams(target._search);
	}

	function URL(url, base) {
		parseUrlInto(this, url, base);
	}
	Object.defineProperties(URL.prototype, {
		protocol: {
			get: function () { return this._protocol; },
			set: function (v) { var s = String(v || '').replace(/:$/, '').toLowerCase(); if (s) this._protocol = s + ':'; },
			enumerable: true, configurable: true
		},
		hostname: {
			get: function () { return this._hostname; },
			set: function (v) { this._hostname = String(v || ''); },
			enumerable: true, configurable: true
		},
		port: {
			get: function () { return this._port; },
			set: function (v) { this._port = String(v == null ? '' : v).replace(/^:/, ''); },
			enumerable: true, configurable: true
		},
		host: {
			get: function () { return this._port ? (this._hostname + ':' + this._port) : this._hostname; },
			set: function (v) {
				var s = String(v || '');
				var col = s.lastIndexOf(':');
				if (col >= 0 && s.indexOf(']') < col) {
					this._hostname = s.slice(0, col);
					this._port = s.slice(col + 1);
				} else {
					this._hostname = s;
					this._port = '';
				}
			},
			enumerable: true, configurable: true
		},
		pathname: {
			get: function () { return this._pathname; },
			set: function (v) {
				var s = String(v || '');
				this._pathname = this._opaque !== null ? s : (s && s[0] !== '/' ? '/' + s : (s || '/'));
			},
			enumerable: true, configurable: true
		},
		search: {
			get: function () { return this._search; },
			set: function (v) {
				var s = String(v || '');
				this._search = s ? (s[0] === '?' ? s : '?' + s) : '';
				this.searchParams = new URLSearchParams(this._search);
			},
			enumerable: true, configurable: true
		},
		hash: {
			get: function () { return this._hash; },
			set: function (v) {
				var s = String(v || '');
				this._hash = s ? (s[0] === '#' ? s : '#' + s) : '';
			},
			enumerable: true, configurable: true
		},
		origin: {
			get: function () { return this._opaque !== null ? 'null' : (this._protocol + '//' + this.host); },
			enumerable: true, configurable: true
		},
		href: {
			get: function () {
				if (this._opaque !== null) return this._protocol + this._opaque;
				return this._protocol + '//' + this.host + this._pathname + this._search + this._hash;
			},
			set: function (v) { parseUrlInto(this, v); },
			enumerable: true, configurable: true
		}
	});
	URL.prototype.toString = function () { return this.href; };
	URL.prototype.toJSON = function () { return this.href; };
	URL.createObjectURL = function () { return 'blob:vita/0'; };
	URL.revokeObjectURL = function () {};
	URL.canParse = function (u, base) {
		if (base === undefined && typeof u === 'string' && u.indexOf(':') < 0) return false;
		try { new URL(u, base); return true; } catch (e) { return false; }
	};
	g.URL = URL;

	// --- Event / CustomEvent / EventTarget --------------------------------------
	function Event(type, opts) {
		opts = opts || {};
		this.type = String(type);
		this.bubbles = !!opts.bubbles;
		this.cancelable = !!opts.cancelable;
		this.defaultPrevented = false;
		this.target = null;
		this.currentTarget = null;
		this._stopped = false;
		this._immediateStopped = false;
		this.timeStamp = __nn.now();
	}
	Event.prototype.preventDefault = function () { this.defaultPrevented = true; };
	Event.prototype.stopPropagation = function () { this._stopped = true; };
	Event.prototype.stopImmediatePropagation = function () { this._stopped = true; this._immediateStopped = true; };
	g.Event = Event;

	function CustomEvent(type, opts) {
		Event.call(this, type, opts);
		this.detail = opts && 'detail' in opts ? opts.detail : null;
	}
	CustomEvent.prototype = Object.create(Event.prototype);
	CustomEvent.prototype.constructor = CustomEvent;
	g.CustomEvent = CustomEvent;
	g.UIEvent = g.MouseEvent = g.TouchEvent = g.PointerEvent = g.KeyboardEvent = g.TransitionEvent = Event;

	function EventTarget() {
		this._listeners = Object.create(null);
	}
	EventTarget.prototype.addEventListener = function (type, fn, opts) {
		if (!fn) return;
		if (!this._listeners) this._listeners = Object.create(null);
		var list = this._listeners[type];
		if (!list) { list = []; this._listeners[type] = list; }
		var once = !!(opts && typeof opts === 'object' && opts.once);
		for (var i = 0; i < list.length; i++) if (list[i].fn === fn) return;
		list.push({ fn: fn, once: once });
	};
	EventTarget.prototype.removeEventListener = function (type, fn) {
		if (!this._listeners || !this._listeners[type]) return;
		var list = this._listeners[type];
		for (var i = list.length - 1; i >= 0; i--) {
			if (list[i].fn === fn) list.splice(i, 1);
		}
	};
	EventTarget.prototype.dispatchEvent = function (ev) {
		if (!ev || !ev.type) return true;
		if (!ev.target) ev.target = this;
		ev.currentTarget = this;
		var onProp = this['on' + ev.type];
		if (typeof onProp === 'function') {
			try { onProp.call(this, ev); } catch (e) { g.console.error(e); }
		}
		var list = this._listeners && this._listeners[ev.type] ? this._listeners[ev.type].slice() : null;
		if (list) {
			for (var i = 0; i < list.length; i++) {
				var ent = list[i];
				if (ent.once) this.removeEventListener(ev.type, ent.fn);
				try {
					if (typeof ent.fn === 'function') ent.fn.call(this, ev);
					else if (ent.fn && typeof ent.fn.handleEvent === 'function') ent.fn.handleEvent(ev);
				} catch (e) {
					g.console.error(e);
				}
				if (ev._immediateStopped) break;
			}
		}
		if (ev.bubbles && !ev._stopped && this.parentNode && typeof this.parentNode.dispatchEvent === 'function') {
			this.parentNode.dispatchEvent(ev);
		}
		return !ev.defaultPrevented;
	};
	g.EventTarget = EventTarget;

	// --- window / screen (960x544 native PS Vita 16:9 mobile landscape) ---------
	g.window = g;
	g.self = g;
	g.top = g;
	g.parent = g;
	g.globalThis = g;
	g.isSecureContext = false;
	g.devicePixelRatio = 1;
	g.innerWidth = 960;
	g.innerHeight = 544;
	g.outerWidth = 960;
	g.outerHeight = 544;
	g.screen = { width: 960, height: 544, availWidth: 960, availHeight: 544, orientation: { type: 'landscape-primary', angle: 0 } };
	// Include Safari token so Noname's iframe sandbox (initRealms) cleanly stays disabled on Vita
	g.navigator = {
		userAgent: 'Mozilla/5.0 (Linux; Android 13; Mobile; PSVita) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile Safari/605.1.15',
		platform: 'PSVita',
		language: 'zh-CN',
		languages: ['zh-CN'],
		maxTouchPoints: 6,
		hardwareConcurrency: 3,
		onLine: false
	};
	g.location = {
		href: 'app://noname/index.html',
		origin: 'app://noname',
		protocol: 'app:',
		host: 'noname',
		hostname: 'noname',
		port: '',
		pathname: '/index.html',
		search: '',
		hash: '',
		reload: function () { __nn.log('[vita] location.reload -> __nn.reload()'); __nn.reload(); }
	};
	g.performance = { now: function () { return __nn.now(); }, timeOrigin: 0 };
	g.crypto = {
		getRandomValues: function (arr) {
			if (!arr) return arr;
			if (arr.buffer && typeof arr.byteLength === 'number') {
				var u8 = new Uint8Array(arr.buffer, arr.byteOffset || 0, arr.byteLength);
				for (var bi = 0; bi < u8.length; bi++) u8[bi] = (Math.random() * 256) | 0;
			} else {
				for (var i = 0; i < arr.length; i++) arr[i] = (Math.random() * 256) | 0;
			}
			return arr;
		}
	};
	g.alert = function (m) { __nn.log('[ALERT] ' + String(m)); };
	g.confirm = function (m) {
		var s = String(m || '');
		if (s.indexOf('未正常载入') >= 0 || s.indexOf('重置游戏') >= 0) {
			__nn.log('[CONFIRM->false] ' + s);
			return false;
		}
		__nn.log('[CONFIRM->true] ' + s);
		return true;
	};
	g.prompt = function (m, d) { return d || ''; };
	g.close = function () { __nn.quit(); };
	g.open = function () { return null; };
	g.matchMedia = function () { return { matches: false, addListener: function () {}, removeListener: function () {}, addEventListener: function () {} }; };
	g.getComputedStyle = function (el) {
		var st = (el && el.style) || {};
		return {
			getPropertyValue: function (k) {
				if (typeof st.getPropertyValue === 'function') return st.getPropertyValue(k);
				return st[k] || '';
			},
			width: st.width || '0px',
			height: st.height || '0px',
			fontSize: st.fontSize || '16px',
			display: st.display || 'block',
			opacity: st.opacity || '1',
			transform: st.transform || 'none',
			backgroundImage: st.backgroundImage || 'none'
		};
	};
	g.getSelection = function () { return { removeAllRanges: function () {}, toString: function () { return ''; } }; };

	var winTarget = new EventTarget();
	g.addEventListener = function (t, fn, o) { winTarget.addEventListener(t, fn, o); };
	g.removeEventListener = function (t, fn, o) { winTarget.removeEventListener(t, fn, o); };
	g.dispatchEvent = function (ev) { return winTarget.dispatchEvent(ev); };

	// Lightweight real childList MutationObserver (powers upstream ChildNodesWatcher & player.$handleEquipChange!)
	g.MutationObserver = function (cb) {
		this._cb = cb;
		this._targets = [];
		this._records = [];
		this._scheduled = false;
	};
	g.MutationObserver.prototype.observe = function (target, opts) {
		if (!target || typeof target !== 'object') return;
		if (!opts || opts.childList || opts.subtree) {
			if (!target._nnMOs) target._nnMOs = [];
			if (target._nnMOs.indexOf(this) < 0) target._nnMOs.push(this);
			if (this._targets.indexOf(target) < 0) this._targets.push(target);
		}
	};
	g.MutationObserver.prototype.disconnect = function () {
		for (var i = 0; i < this._targets.length; i++) {
			var list = this._targets[i]._nnMOs;
			if (list) {
				var idx = list.indexOf(this);
				if (idx >= 0) list.splice(idx, 1);
			}
		}
		this._targets.length = 0;
		this._records.length = 0;
	};
	g.MutationObserver.prototype.takeRecords = function () {
		var r = this._records.slice();
		this._records.length = 0;
		return r;
	};
	g.__nnNotifyChildList = function (target, added, removed) {
		var list = target && target._nnMOs;
		if (!list || list.length === 0) return;
		var rec = { type: 'childList', target: target, addedNodes: added || [], removedNodes: removed || [] };
		for (var i = 0; i < list.length; i++) {
			var mo = list[i];
			mo._records.push(rec);
			if (!mo._scheduled) {
				mo._scheduled = true;
				(function (obs) {
					queueMicrotask(function () {
						obs._scheduled = false;
						if (obs._records.length > 0 && typeof obs._cb === 'function') {
							var batch = obs._records.slice();
							obs._records.length = 0;
							try { obs._cb(batch, obs); } catch (e) {}
						}
					});
				})(mo);
			}
		}
	};
	g.ResizeObserver = function () { this.observe = function () {}; this.unobserve = function () {}; this.disconnect = function () {}; };
	g.IntersectionObserver = function () { this.observe = function () {}; this.unobserve = function () {}; this.disconnect = function () {}; };
	g.AbortController = function () {
		var sig = new EventTarget();
		sig.aborted = false;
		sig.reason = undefined;
		sig.onabort = null;
		sig.throwIfAborted = function () { if (this.aborted) throw this.reason; };
		this.signal = sig;
		this.abort = function (reason) {
			if (sig.aborted) return;
			sig.aborted = true;
			sig.reason = reason !== undefined ? reason : new Error('AbortError');
			sig.dispatchEvent(new Event('abort'));
		};
	};
	function Blob(parts, opts) {
		var chunks = [];
		var total = 0;
		var enc = null;
		if (Array.isArray(parts)) {
			for (var i = 0; i < parts.length; i++) {
				var p = parts[i];
				var u8 = null;
				if (p instanceof Blob) {
					u8 = p._bytes;
				} else if (p instanceof ArrayBuffer) {
					u8 = new Uint8Array(p);
				} else if (ArrayBuffer.isView && ArrayBuffer.isView(p)) {
					u8 = new Uint8Array(p.buffer, p.byteOffset, p.byteLength);
				} else if (p !== undefined && p !== null) {
					if (!enc) enc = new TextEncoder();
					u8 = enc.encode(String(p));
				}
				if (u8 && u8.byteLength > 0) {
					chunks.push(u8);
					total += u8.byteLength;
				}
			}
		}
		var merged = new Uint8Array(total);
		var off = 0;
		for (var ci = 0; ci < chunks.length; ci++) {
			merged.set(chunks[ci], off);
			off += chunks[ci].byteLength;
		}
		this._bytes = merged;
		this.size = total;
		this.type = (opts && opts.type) ? String(opts.type).toLowerCase() : '';
	}
	Blob.prototype.arrayBuffer = function () {
		return Promise.resolve(this._bytes.slice().buffer);
	};
	Blob.prototype.text = function () {
		return Promise.resolve(new TextDecoder().decode(this._bytes));
	};
	Blob.prototype.slice = function (start, end, type) {
		return new Blob([this._bytes.slice(start || 0, end)], { type: type || '' });
	};
	Object.defineProperty(Blob.prototype, Symbol.toStringTag, { value: 'Blob', configurable: true });
	g.Blob = Blob;
	g.FileReader = function () {
		this.result = null;
		this.readAsText = function (blob) {
			var self = this;
			if (blob && typeof blob.text === 'function') {
				blob.text().then(function (txt) { self.result = txt; if (self.onload) self.onload({ target: self }); });
			} else {
				self.result = '';
				if (self.onload) self.onload({ target: self });
			}
		};
		this.readAsArrayBuffer = function (blob) {
			var self = this;
			if (blob && typeof blob.arrayBuffer === 'function') {
				blob.arrayBuffer().then(function (ab) { self.result = ab; if (self.onload) self.onload({ target: self }); });
			} else {
				self.result = new ArrayBuffer(0);
				if (self.onload) self.onload({ target: self });
			}
		};
		this.readAsDataURL = function (blob) {
			var self = this;
			var type = (blob && blob.type) || 'application/octet-stream';
			if (blob && blob._bytes) {
				var bin = '';
				for (var i = 0; i < blob._bytes.length; i++) bin += String.fromCharCode(blob._bytes[i]);
				self.result = 'data:' + type + ';base64,' + g.btoa(bin);
			} else {
				self.result = '';
			}
			if (self.onload) self.onload({ target: self });
		};
	};

	// --- Snapshot-safe timers & rAF (O(1) nextDueAt early-out, zero-alloc 2-arg setTimeout!) ---
	var timers = [];
	var _timerScratch = [];
	var nextTid = 1;
	var nextDueAt = Infinity;
	g.setTimeout = function (fn, ms) {
		var args = arguments.length > 2 ? Array.prototype.slice.call(arguments, 2) : null;
		var id = nextTid++;
		var delay = Number(ms) || 0;
		if (delay < 0) delay = 0;
		var at = __nn.now() + delay;
		if (at < nextDueAt) nextDueAt = at;
		timers.push({ id: id, fn: fn, args: args, at: at, repeat: 0, cleared: false });
		return id;
	};
	g.setInterval = function (fn, ms) {
		var args = arguments.length > 2 ? Array.prototype.slice.call(arguments, 2) : null;
		var id = nextTid++;
		var iv = Number(ms) > 0 ? Number(ms) : 1;
		var at = __nn.now() + iv;
		if (at < nextDueAt) nextDueAt = at;
		timers.push({ id: id, fn: fn, args: args, at: at, repeat: iv, cleared: false });
		return id;
	};
	g.clearTimeout = g.clearInterval = function (id) {
		for (var i = 0; i < timers.length; i++) {
			if (timers[i].id === id) { timers[i].cleared = true; timers.splice(i, 1); return; }
		}
	};
	var _activeWs = [];
	g.__nnPollWebSockets = function () {
		if (!_activeWs.length || typeof __nn.ws_poll !== 'function') return;
		for (var wi = _activeWs.length - 1; wi >= 0; wi--) {
			var ws = _activeWs[wi];
			if (!ws || ws._id <= 0) { _activeWs.splice(wi, 1); continue; }
			var evs = __nn.ws_poll(ws._id);
			var st = __nn.ws_state(ws._id);
			var sawClose = false;
			if (evs && evs.length) {
				for (var ei = 0; ei < evs.length; ei++) {
					var ev = evs[ei];
					if (ev.type === 'open') {
						ws.readyState = 1;
						ws.dispatchEvent(new Event('open'));
					} else if (ev.type === 'message') {
						var me = new Event('message');
						me.data = ev.data;
						ws.dispatchEvent(me);
					} else if (ev.type === 'error') {
						ws.dispatchEvent(new Event('error'));
					} else if (ev.type === 'close') {
						sawClose = true;
						ws.readyState = 3;
						var ce = new Event('close');
						ce.code = ev.code || 1000;
						ce.reason = ev.reason || '';
						ce.wasClean = (ce.code === 1000 || ce.code === 1001);
						ws.dispatchEvent(ce);
					}
				}
			}
			if (!sawClose) ws.readyState = st;
			if (sawClose || (st === 3 && (!evs || !evs.length))) {
				ws.readyState = 3;
				ws._id = -1;
				_activeWs.splice(wi, 1);
			}
		}
	};

	g.__nnRunTimers = function () {
		g.__nnPollWebSockets();
		var n = timers.length;
		if (!n) return;
		var now = __nn.now();
		if (now < nextDueAt) return;
		var wallStart = __nn.wall_ms ? __nn.wall_ms() : 0;
		var budgetMs = (g.__noname && g.__noname.game && g.__noname.game.players && g.__noname.game.players.length > 0) ? 5.0 : 24.0;
		_timerScratch.length = 0;
		for (var si = 0; si < n; si++) _timerScratch.push(timers[si]);
		var ran = 0;
		for (var i = 0; i < n; i++) {
			var t = _timerScratch[i];
			if (!t || t.cleared || now < t.at) continue;
			if (ran >= 1 && wallStart && (__nn.wall_ms() - wallStart) >= budgetMs) break;
			ran++;
			if (!t.repeat) {
				t.cleared = true;
				var idx = timers.indexOf(t);
				if (idx >= 0) timers.splice(idx, 1);
			} else {
				t.at = now + t.repeat;
			}
			try {
				if (typeof t.fn === 'function') {
					if (t.args) t.fn.apply(g, t.args);
					else t.fn();
				} else if (typeof t.fn === 'string') {
					(0, eval)(t.fn);
				}
			} catch (e) {
				g.console.error('timer error:', e);
			}
		}
		_timerScratch.length = 0;
		var minAt = Infinity;
		for (var mi = 0; mi < timers.length; mi++) {
			if (timers[mi].at < minAt) minAt = timers[mi].at;
		}
		nextDueAt = minAt;
	};

	var rafQueue = [];
	var nextRaf = 1;
	g.requestAnimationFrame = function (fn) {
		var id = nextRaf++;
		rafQueue.push({ id: id, fn: fn });
		return id;
	};
	g.cancelAnimationFrame = function (id) {
		for (var i = 0; i < rafQueue.length; i++) {
			if (rafQueue[i].id === id) { rafQueue.splice(i, 1); return; }
		}
	};
	g.__nnRunRAF = function (ts) {
		if (!rafQueue.length) return;
		var q = rafQueue;
		rafQueue = [];
		for (var i = 0; i < q.length; i++) {
			try { q[i].fn(ts); } catch (e) { g.console.error('rAF error:', e); }
		}
	};

	// --- Non-enumerable browser-faithful localStorage (RF3 proven pattern) ------
	var LSProto = {};
	function lsDef(k, fn) {
		Object.defineProperty(LSProto, k, { value: fn, enumerable: false, writable: true, configurable: true });
	}
	var store = Object.create(LSProto);
	var lsSeen = Object.create(null);
	var lsOnDisk = Object.create(null);
	var diskKeys = __nn.storage_keys();
	if (Array.isArray(diskKeys)) {
		for (var dk0 = 0; dk0 < diskKeys.length; dk0++) lsOnDisk[String(diskKeys[dk0])] = 1;
	}
	function lsOwnKeys() {
		var out = [];
		for (var k in store) if (Object.prototype.hasOwnProperty.call(store, k)) out.push(k);
		return out;
	}
	function lsRead(k) {
		if (lsSeen[k]) return null;
		lsSeen[k] = 1;
		if (!lsOnDisk[k]) return null;
		var v = __nn.storage_get(k);
		if (v === null || v === undefined) { delete lsOnDisk[k]; return null; }
		var sv = String(v);
		Object.defineProperty(store, k, { value: sv, writable: true, enumerable: true, configurable: true });
		return sv;
	}
	lsDef('getItem', function (k) {
		k = String(k);
		return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : lsRead(k);
	});
	lsDef('setItem', function (k, v) {
		k = String(k);
		var sv = String(v);
		if (lsOnDisk[k] && lsSeen[k] && Object.prototype.hasOwnProperty.call(store, k) && store[k] === sv) return;
		__nn.storage_set(k, sv);
		lsOnDisk[k] = 1;
		Object.defineProperty(store, k, { value: sv, writable: true, enumerable: true, configurable: true });
		lsSeen[k] = 1;
	});
	lsDef('removeItem', function (k) {
		k = String(k);
		if (lsOnDisk[k]) {
			__nn.storage_set(k, null);
			delete lsOnDisk[k];
		}
		delete store[k];
		lsSeen[k] = 1;
	});
	lsDef('clear', function () {
		var keys = lsOwnKeys();
		for (var i = 0; i < keys.length; i++) LSProto.removeItem.call(store, keys[i]);
	});
	lsDef('key', function (i) { var keys = lsOwnKeys(); return keys[i] === undefined ? null : keys[i]; });
	Object.defineProperty(LSProto, 'length', {
		get: function () { return lsOwnKeys().length; },
		enumerable: false, configurable: true
	});
	if (Array.isArray(diskKeys)) {
		for (var di = 0; di < diskKeys.length; di++) {
			(function (k) {
				Object.defineProperty(store, k, {
					get: function () { return lsRead(k); },
					set: function (v) { LSProto.setItem.call(store, k, v); },
					enumerable: true, configurable: true
				});
			})(String(diskKeys[di]));
		}
	}
	g.localStorage = store;
	g.sessionStorage = Object.create(null);
	g.sessionStorage.getItem = function (k) { return this[k] === undefined ? null : this[k]; };
	g.sessionStorage.setItem = function (k, v) { this[k] = String(v); };
	g.sessionStorage.removeItem = function (k) { delete this[k]; };

	// --- Crash-safe debounced disk-backed IndexedDB shim for Noname config & data stores --
	var idbCache = Object.create(null);
	var idbDirty = Object.create(null);
	var idbLastJson = Object.create(null);
	var idbFlushTimer = 0;
	var _inIdbWrite = false;
	var _rawVfsWriteBytes = __nn.vfs_write_bytes;
	var _rawVfsWriteText = __nn.vfs_write_text;
	function onExternalIdbFileWrite(rel) {
		if (_inIdbWrite || typeof rel !== 'string') return;
		if (rel.indexOf('saves/idb_') === 0 && rel.slice(-5) === '.json') {
			var sname = rel.slice(10, -5);
			for (var fk in idbDirty) {
				if (Object.prototype.hasOwnProperty.call(idbDirty, fk) && idbDirty[fk] === sname) delete idbDirty[fk];
			}
			var suf = '__' + sname;
			for (var ck in idbCache) {
				if (Object.prototype.hasOwnProperty.call(idbCache, ck) && ck.slice(-suf.length) === suf) delete idbCache[ck];
			}
		}
	}
	if (typeof _rawVfsWriteBytes === 'function') {
		__nn.vfs_write_bytes = function (rel, data) {
			var r = _rawVfsWriteBytes(rel, data);
			onExternalIdbFileWrite(rel);
			return r;
		};
	}
	if (typeof _rawVfsWriteText === 'function') {
		__nn.vfs_write_text = function (rel, txt) {
			var r = _rawVfsWriteText(rel, txt);
			onExternalIdbFileWrite(rel);
			return r;
		};
	}
	var _rawVfsWriteTextAsync = __nn.vfs_write_text_async;
	function idbWriteNow(fullKey, storeName, forceSync) {
		if (storeName === 'video') return;
		var map = idbCache[fullKey];
		if (!map) return;
		if (storeName === 'config' && typeof g.__nnMergeVitaPrefsIntoConfig === 'function') {
			try { g.__nnMergeVitaPrefsIntoConfig(map); } catch (e) {}
		}
		_inIdbWrite = true;
		try {
			var json = JSON.stringify(map);
			if (idbLastJson[fullKey] === json) return;
			idbLastJson[fullKey] = json;
			var dstPath = 'saves/idb_' + storeName + '.json';
			/* Use Core 1 async disk writer during gameplay to eliminate 375-2,760ms Core 0 stalls!
			 * Synchronous write is used ONLY when forceSync === true (quit / reload). */
			if (!forceSync && typeof _rawVfsWriteTextAsync === 'function') {
				_rawVfsWriteTextAsync(dstPath, json);
			} else if (typeof _rawVfsWriteText === 'function') {
				_rawVfsWriteText(dstPath, json);
			} else {
				_rawVfsWriteBytes(dstPath, new TextEncoder().encode(json));
			}
		} catch (e) {
			g.console.error('idbWriteNow(' + storeName + ') failed:', e);
		} finally {
			_inIdbWrite = false;
		}
	}
	function flushAllIdb(forceSync) {
		if (idbFlushTimer) { g.clearTimeout(idbFlushTimer); idbFlushTimer = 0; }
		for (var fk in idbDirty) {
			if (!Object.prototype.hasOwnProperty.call(idbDirty, fk)) continue;
			var sname = idbDirty[fk];
			delete idbDirty[fk];
			idbWriteNow(fk, sname, !!forceSync);
		}
	}
	g.__nnFlushAllIdb = function () { flushAllIdb(true); };
	g.__nnClearIdbCache = function (storeName) {
		if (typeof storeName === 'string' && storeName.length > 0) {
			var suf = '__' + storeName;
			for (var fk in idbDirty) {
				if (Object.prototype.hasOwnProperty.call(idbDirty, fk) && idbDirty[fk] === storeName) delete idbDirty[fk];
			}
			for (var ck in idbCache) {
				if (Object.prototype.hasOwnProperty.call(idbCache, ck) && ck.slice(-suf.length) === suf) delete idbCache[ck];
			}
			return;
		}
		/* Flush dirty non-config stores before clearing all cache so data/video writes are never lost. */
		for (var dfk in idbDirty) {
			if (!Object.prototype.hasOwnProperty.call(idbDirty, dfk)) continue;
			var ds = idbDirty[dfk];
			delete idbDirty[dfk];
			if (ds !== 'config') idbWriteNow(dfk, ds);
		}
		if (idbFlushTimer) { g.clearTimeout(idbFlushTimer); idbFlushTimer = 0; }
		idbDirty = Object.create(null);
		idbCache = Object.create(null);
	};
	function idbLoadStore(dbName, storeName) {
		var fullKey = dbName + '__' + storeName;
		if (idbCache[fullKey]) return idbCache[fullKey];
		var map = Object.create(null);
		/* Video recording is disabled (`video: "0"`) on PS Vita — never waste boot time parsing stale idb_video.json */
		if (storeName !== 'video') {
			var raw = __nn.vfs_read_text('saves/idb_' + storeName + '.json');
			if (raw) {
				idbLastJson[fullKey] = raw;
				try {
					var parsed = JSON.parse(raw);
					if (parsed && typeof parsed === 'object') {
						for (var k in parsed) if (Object.prototype.hasOwnProperty.call(parsed, k)) map[k] = parsed[k];
					}
				} catch (e) {}
			}
		}
		idbCache[fullKey] = map;
		return map;
	}
	function idbFlushStore(dbName, storeName) {
		if (storeName === 'video') return;
		var fullKey = dbName + '__' + storeName;
		idbDirty[fullKey] = storeName;
		if (!idbFlushTimer) {
			idbFlushTimer = g.setTimeout(flushAllIdb, 800);
		}
	}
	function makeIdbReq(run) {
		var req = { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
		Promise.resolve().then(function () {
			try { run(req); } catch (e) {
				req.error = e;
				if (typeof req.onerror === 'function') req.onerror({ target: req });
			}
		});
		return req;
	}
	function makeObjectStore(dbName, storeName, keyPath) {
		var map = idbLoadStore(dbName, storeName);
		return {
			get: function (k) {
				return makeIdbReq(function (req) {
					req.result = Object.prototype.hasOwnProperty.call(map, String(k)) ? map[String(k)] : undefined;
					if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
				});
			},
			put: function (val, k) {
				var key = k !== undefined ? String(k) : (keyPath && val && val[keyPath] !== undefined ? String(val[keyPath]) : String(Date.now()));
				return makeIdbReq(function (req) {
					map[key] = val;
					idbFlushStore(dbName, storeName);
					req.result = key;
					if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
				});
			},
			add: function (val, k) { return this.put(val, k); },
			delete: function (k) {
				return makeIdbReq(function (req) {
					delete map[String(k)];
					idbFlushStore(dbName, storeName);
					req.result = undefined;
					if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
				});
			},
			clear: function () {
				return makeIdbReq(function (req) {
					for (var k in map) delete map[k];
					idbFlushStore(dbName, storeName);
					req.result = undefined;
					if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
				});
			},
			getAll: function () {
				return makeIdbReq(function (req) {
					var arr = [];
					for (var k in map) if (Object.prototype.hasOwnProperty.call(map, k)) arr.push(map[k]);
					req.result = arr;
					if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
				});
			},
			getAllKeys: function () {
				return makeIdbReq(function (req) {
					req.result = Object.keys(map);
					if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
				});
			},
			openCursor: function () {
				var req = { result: null, error: null, onsuccess: null, onerror: null };
				var keys = Object.keys(map);
				var idx = 0;
				function step() {
					Promise.resolve().then(function () {
						if (idx < keys.length) {
							var k = keys[idx++];
							req.result = { key: k, primaryKey: k, value: map[k], continue: step };
						} else {
							req.result = null;
						}
						if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
					});
				}
				step();
				return req;
			}
		};
	}
	g.indexedDB = {
		open: function (name) {
			var dbName = String(name || 'noname_data');
			var storeList = [];
			var keyPaths = Object.create(null);
			var db = {
				name: dbName,
				objectStoreNames: {
					contains: function (s) { return storeList.indexOf(s) >= 0; },
					get length() { return storeList.length; }
				},
				createObjectStore: function (s, opts) {
					if (storeList.indexOf(s) < 0) storeList.push(s);
					if (opts && opts.keyPath) keyPaths[s] = opts.keyPath;
					return makeObjectStore(dbName, s, keyPaths[s]);
				},
				transaction: function (stores) {
					var tx = {
						oncomplete: null, onerror: null, onabort: null,
						objectStore: function (s) { return makeObjectStore(dbName, s, keyPaths[s]); }
					};
					Promise.resolve().then(function () {
						return Promise.resolve();
					}).then(function () {
						if (typeof tx.oncomplete === 'function') tx.oncomplete({ target: tx });
					});
					return tx;
				},
				close: function () {}
			};
			var req = { result: db, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
			Promise.resolve().then(function () {
				if (typeof req.onupgradeneeded === 'function') req.onupgradeneeded({ target: req });
				if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
			});
			return req;
		},
		deleteDatabase: function (name) {
			var dbName = String(name || '');
			return makeIdbReq(function (req) {
				var pre = dbName ? dbName + '__' : '';
				for (var fk in idbDirty) {
					if (Object.prototype.hasOwnProperty.call(idbDirty, fk) && (!pre || fk.indexOf(pre) === 0)) delete idbDirty[fk];
				}
				for (var ck in idbCache) {
					if (Object.prototype.hasOwnProperty.call(idbCache, ck) && (!pre || ck.indexOf(pre) === 0)) delete idbCache[ck];
				}
				if (typeof __nn.vfs_remove === 'function') {
					var known = ['config', 'data', 'video'];
					for (var i = 0; i < known.length; i++) {
						try { __nn.vfs_remove('saves/idb_' + known[i] + '.json'); } catch (e) {}
					}
				}
				if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
			});
		}
	};

	// --- VFS URL normalizer + fetch + EventTarget XMLHttpRequest ----------------
	function toVfsRel(url) {
		var s = String(url || '').replace(/\\/g, '/');
		var q = s.indexOf('?');
		if (q >= 0) s = s.slice(0, q);
		var h = s.indexOf('#');
		if (h >= 0) s = s.slice(0, h);
		if (s.indexOf('app://noname/') === 0) s = s.slice(13);
		else if (s.indexOf('app0:/') === 0) s = s.slice(6);
		else if (s.indexOf('app0:') === 0) s = s.slice(5);
		while (s.indexOf('./') === 0) s = s.slice(2);
		while (s.indexOf('/') === 0) s = s.slice(1);
		return s;
	}
	g.__nnToVfsRel = toVfsRel;

	g.fetch = function (url) {
		return new Promise(function (resolve, reject) {
			var rel = toVfsRel(url);
			var ab = __nn.vfs_read_bytes(rel);
			if (ab === null) {
				resolve({
					ok: false, status: 404, statusText: 'Not Found',
					headers: { get: function () { return ''; } },
					text: function () { return Promise.resolve(''); },
					json: function () { return Promise.reject(new Error('404 ' + rel)); },
					arrayBuffer: function () { return Promise.resolve(new ArrayBuffer(0)); }
				});
				return;
			}
			var u8 = new Uint8Array(ab);
			resolve({
				ok: true, status: 200, statusText: 'OK',
				headers: { get: function () { return 'application/octet-stream'; } },
				text: function () { return Promise.resolve(new TextDecoder().decode(u8)); },
				json: function () { return Promise.resolve(JSON.parse(new TextDecoder().decode(u8))); },
				arrayBuffer: function () { return Promise.resolve(ab); },
				blob: function () { return Promise.resolve(new g.Blob([u8])); }
			});
		});
	};

	function XMLHttpRequest() {
		EventTarget.call(this);
		this.readyState = 0;
		this.status = 0;
		this.statusText = '';
		this.responseText = '';
		this.response = '';
		this.responseType = '';
		this._url = '';
		this._async = true;
	}
	XMLHttpRequest.prototype = Object.create(EventTarget.prototype);
	XMLHttpRequest.prototype.constructor = XMLHttpRequest;
	XMLHttpRequest.prototype.open = function (method, url, asyncFlag) {
		this._url = String(url || '');
		this._async = asyncFlag !== false;
		this.readyState = 1;
	};
	XMLHttpRequest.prototype.setRequestHeader = function () {};
	XMLHttpRequest.prototype.overrideMimeType = function () {};
	XMLHttpRequest.prototype.send = function () {
		var self = this;
		var run = function () {
			var rel = toVfsRel(self._url);
			if (self.responseType === 'arraybuffer') {
				var ab = __nn.vfs_read_bytes(rel);
				self.readyState = 4;
				self.status = ab === null ? 404 : 200;
				self.statusText = ab === null ? 'Not Found' : 'OK';
				self.response = ab;
			} else {
				var txt = __nn.vfs_read_text(rel);
				self.readyState = 4;
				self.status = txt === null ? 404 : 200;
				self.statusText = txt === null ? 'Not Found' : 'OK';
				self.responseText = txt === null ? '' : txt;
				self.response = self.responseText;
			}
			self.dispatchEvent(new Event('readystatechange'));
			if (self.status === 200) self.dispatchEvent(new Event('load'));
			else self.dispatchEvent(new Event('error'));
			self.dispatchEvent(new Event('loadend'));
		};
		if (this._async) Promise.resolve().then(run);
		else run();
	};
	g.XMLHttpRequest = XMLHttpRequest;
	if (typeof g.focus !== 'function') g.focus = function () {};
	if (typeof g.blur !== 'function') g.blur = function () {};
	if (typeof g.alert !== 'function') g.alert = function (m) { __nn.log('[ALERT] ' + m); };
	if (typeof g.confirm !== 'function') g.confirm = function () { return false; };
	if (typeof g.prompt !== 'function') g.prompt = function () { return null; };

	// --- Native RFC 6455 WebSocket (SceNet on PS Vita / POSIX sockets on Desktop) ---
	function WebSocket(url, protocols) {
		EventTarget.call(this);
		this.url = String(url || '');
		this.protocol = '';
		this.extensions = '';
		this.binaryType = 'arraybuffer';
		this.bufferedAmount = 0;
		this.onopen = null;
		this.onmessage = null;
		this.onerror = null;
		this.onclose = null;
		this.readyState = 0;
		if (typeof __nn.ws_open !== 'function') {
			throw new Error('WebSocket native transport unavailable');
		}
		var id = __nn.ws_open(this.url);
		if (id < 1) {
			throw new SyntaxError('Invalid WebSocket URL: ' + this.url);
		}
		this._id = id;
		_activeWs.push(this);
	}
	WebSocket.CONNECTING = 0;
	WebSocket.OPEN = 1;
	WebSocket.CLOSING = 2;
	WebSocket.CLOSED = 3;
	WebSocket.prototype = Object.create(EventTarget.prototype);
	WebSocket.prototype.constructor = WebSocket;
	WebSocket.prototype.CONNECTING = 0;
	WebSocket.prototype.OPEN = 1;
	WebSocket.prototype.CLOSING = 2;
	WebSocket.prototype.CLOSED = 3;
	WebSocket.prototype.send = function (data) {
		if (this._id < 1 || this.readyState !== 1) return;
		if (data instanceof ArrayBuffer) {
			__nn.ws_send(this._id, data);
		} else if (ArrayBuffer.isView && ArrayBuffer.isView(data)) {
			__nn.ws_send(this._id, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
		} else {
			__nn.ws_send(this._id, String(data === undefined ? '' : data));
		}
	};
	WebSocket.prototype.close = function (code, reason) {
		if (this._id < 1) return;
		this.readyState = 2;
		__nn.ws_close(this._id, code || 1000, reason ? String(reason) : '');
	};
	g.WebSocket = WebSocket;

	// --- Time-sliced AI coroutine helper (enforces <= 3.5 ms per frame on Vita) --
	var frameBudgetStart = 0;
	g.__nnBeginFrameBudget = function () { frameBudgetStart = __nn.now(); };
	g.__nnYieldIfOverBudget = function (limitMs) {
		var lim = limitMs || 3.5;
		if (__nn.now() - frameBudgetStart >= lim) {
			return new Promise(function (resolve) { g.requestAnimationFrame(function () { resolve(); }); });
		}
		return null;
	};
})(globalThis);

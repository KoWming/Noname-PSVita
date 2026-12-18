// noname_dom_bridge.js -- Scheme A Noname-DOM Facade + PocketJS HostOps Batch Encoder.
//
// Two clean layers:
//  1. PKProp / PKBatch: single-crossing Int32Array HostOps encoder driving real pocketjs-core.
//  2. Full HTMLDivElement / HTMLElement / Element / Node / EventTarget virtual DOM built on
//     native C11 NonameNode (JS_SetOpaque + O(1) class bitmask) for 100% real upstream Noname
//     compatibility without creating Taffy nodes for invisible/offscreen game DOM objects.
(function (g) {
	'use strict';

	// Mirrors pocket_spec::prop & NodeType constants (upstream/pocketjs/engine/spec/src/lib.rs)
	var P = {
		VIEW: 0, TEXT: 1, IMAGE: 2,
		WIDTH: 1, HEIGHT: 2, MIN_W: 3, MIN_H: 4, MAX_W: 5, MAX_H: 6,
		PAD_T: 8, PAD_R: 9, PAD_B: 10, PAD_L: 11,
		MAR_T: 12, MAR_R: 13, MAR_B: 14, MAR_L: 15,
		GAP: 16, FLEX_DIR: 17, JUSTIFY: 18, ALIGN: 19, GROW: 20, SHRINK: 21,
		POS_TYPE: 24, INSET_T: 25, INSET_R: 26, INSET_B: 27, INSET_L: 28,
		DISPLAY: 29, OVERFLOW: 30, Z_INDEX: 31, HIT_PASS: 32,
		BG_COLOR: 64, GRAD_FROM: 65, GRAD_TO: 66, GRAD_DIR: 67,
		RADIUS: 68, OPACITY: 69, BORDER_COLOR: 70, BORDER_WIDTH: 71, SHADOW: 72,
		TEXT_COLOR: 96, FONT_SLOT: 97, TEXT_ALIGN: 98, LINE_HEIGHT: 99,
		TRANSLATE_X: 128, TRANSLATE_Y: 129, SCALE: 130, ROTATE: 131,
		EASE_LINEAR: 0, EASE_OUT: 2, EASE_IN_OUT: 3, EASE_OUT_BACK: 4, EASE_SPRING: 5, EASE_SPRING_BOUNCY: 6
	};
	g.PKProp = P;

	function argbToAbgr(c) {
		var a = (c >>> 24) & 0xff;
		var r = (c >>> 16) & 0xff;
		var g_ = (c >>> 8) & 0xff;
		var b = c & 0xff;
		return ((a << 24) | (b << 16) | (g_ << 8) | r) >>> 0;
	}
	g.pkColor = argbToAbgr;

	var f32View = new Float32Array(1);
	var i32View = new Int32Array(f32View.buffer);
	function f32Bits(v) { f32View[0] = v; return i32View[0]; }

	var batchBuf = __nn.batch_buf;
	var batchPos = 0;

	var Batch = {
		setF32: function (id, prop, val) {
			if (batchPos + 4 > batchBuf.length) Batch.flush();
			batchBuf[batchPos++] = 1;
			batchBuf[batchPos++] = id;
			batchBuf[batchPos++] = prop;
			batchBuf[batchPos++] = f32Bits(val);
		},
		setU32: function (id, prop, val) {
			if (batchPos + 4 > batchBuf.length) Batch.flush();
			batchBuf[batchPos++] = 1;
			batchBuf[batchPos++] = id;
			batchBuf[batchPos++] = prop;
			batchBuf[batchPos++] = val | 0;
		},
		setColor: function (id, prop, argb) {
			Batch.setU32(id, prop, argbToAbgr(argb));
		},
		insert: function (parentId, childId, anchorId) {
			if (batchPos + 4 > batchBuf.length) Batch.flush();
			batchBuf[batchPos++] = 2;
			batchBuf[batchPos++] = parentId;
			batchBuf[batchPos++] = childId;
			batchBuf[batchPos++] = anchorId || 0;
		},
		remove: function (parentId, childId) {
			if (batchPos + 3 > batchBuf.length) Batch.flush();
			batchBuf[batchPos++] = 3;
			batchBuf[batchPos++] = parentId;
			batchBuf[batchPos++] = childId;
		},
		destroy: function (id) {
			if (batchPos + 2 > batchBuf.length) Batch.flush();
			batchBuf[batchPos++] = 4;
			batchBuf[batchPos++] = id;
		},
		setImage: function (id, texHandle) {
			if (batchPos + 3 > batchBuf.length) Batch.flush();
			batchBuf[batchPos++] = 5;
			batchBuf[batchPos++] = id;
			batchBuf[batchPos++] = texHandle | 0;
		},
		animate: function (id, prop, target, durMs, easing) {
			if (batchPos + 6 > batchBuf.length) Batch.flush();
			batchBuf[batchPos++] = 6;
			batchBuf[batchPos++] = id;
			batchBuf[batchPos++] = prop;
			batchBuf[batchPos++] = f32Bits(target);
			batchBuf[batchPos++] = durMs | 0;
			batchBuf[batchPos++] = easing | 0;
		},
		setLayoutMode: function (id, mode) {
			if (batchPos + 3 > batchBuf.length) Batch.flush();
			batchBuf[batchPos++] = 8;
			batchBuf[batchPos++] = id;
			batchBuf[batchPos++] = mode | 0;
		},
		flush: function () {
			if (batchPos > 0) {
				__nn.pk_exec_batch(batchPos);
				batchPos = 0;
			}
		}
	};
	g.PKBatch = Batch;

	// ============================================================================
	// Full DOM Prototype Chain for upstream libnoname/noname
	// EventTarget -> Node -> Element -> HTMLElement -> HTMLDivElement
	// ============================================================================
	var EventTarget = g.EventTarget;
	var Event = g.Event;

	function Node() {
		EventTarget.call(this);
	}
	Node.ELEMENT_NODE = 1;
	Node.TEXT_NODE = 3;
	Node.COMMENT_NODE = 8;
	Node.DOCUMENT_NODE = 9;
	Node.DOCUMENT_FRAGMENT_NODE = 11;
	Node.prototype = Object.create(EventTarget.prototype);
	Node.prototype.constructor = Node;

	Object.defineProperties(Node.prototype, {
		firstChild: { get: function () { return this.childNodes && this.childNodes.length ? this.childNodes[0] : null; } },
		lastChild: { get: function () { return this.childNodes && this.childNodes.length ? this.childNodes[this.childNodes.length - 1] : null; } },
		nextSibling: {
			get: function () {
				var p = this.parentNode;
				if (!p || !p.childNodes) return null;
				var i = p.childNodes.indexOf(this);
				return (i >= 0 && i + 1 < p.childNodes.length) ? p.childNodes[i + 1] : null;
			}
		},
		previousSibling: {
			get: function () {
				var p = this.parentNode;
				if (!p || !p.childNodes) return null;
				var i = p.childNodes.indexOf(this);
				return i > 0 ? p.childNodes[i - 1] : null;
			}
		},
		parentElement: { get: function () { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; } },
		isConnected: {
			get: function () {
				var c = this;
				while (c) {
					if (c === g.document || c === g.document.documentElement || c === g.document.body || c === g.document.head) return true;
					c = c.parentNode;
				}
				return false;
			}
		},
		textContent: {
			get: function () {
				if (this.nodeType === 3 || this.nodeType === 8) return this._data || '';
				var out = '';
				var cn = this.childNodes;
				if (cn) for (var i = 0; i < cn.length; i++) out += cn[i].textContent;
				return out;
			},
			set: function (v) {
				if (this.nodeType === 3 || this.nodeType === 8) { this._data = String(v == null ? '' : v); return; }
				clearChildren(this);
				var s = String(v == null ? '' : v);
				if (s.length) this.appendChild(createTextNode(s));
			}
		}
	});

	function clearChildren(el) {
		var cn = el.childNodes;
		if (!cn) return;
		for (var i = 0; i < cn.length; i++) cn[i].parentNode = null;
		cn.length = 0;
	}

	function onChildAttached(parent, child) {
		if (!child || child.nodeType !== 1) return;
		if (child.tagName === 'SCRIPT' && child.src && !child._nnLoaded) {
			child._nnLoaded = true;
			var src = child.src;
			Promise.resolve().then(function () {
				var ok = __nn.eval_vfs_script(src);
				child.dispatchEvent(new Event(ok ? 'load' : 'error'));
			});
		} else if (child.tagName === 'LINK' && child.rel === 'stylesheet' && !child._nnLoaded) {
			child._nnLoaded = true;
			Promise.resolve().then(function () {
				child.dispatchEvent(new Event('load'));
			});
		}
	}

	Node.prototype.appendChild = function (child) {
		if (!child) return child;
		if (child.nodeType === 11) {
			var kids = child.childNodes.slice();
			for (var i = 0; i < kids.length; i++) this.appendChild(kids[i]);
			return child;
		}
		if (child.parentNode && child.parentNode !== this) child.parentNode.removeChild(child);
		else if (child.parentNode === this) {
			var old = this.childNodes.indexOf(child);
			if (old >= 0) this.childNodes.splice(old, 1);
		}
		this.childNodes.push(child);
		child.parentNode = this;
		onChildAttached(this, child);
		if (this._nnMOs && g.__nnNotifyChildList) g.__nnNotifyChildList(this, [child], []);
		return child;
	};

	Node.prototype.insertBefore = function (child, ref) {
		if (!child || child === ref) return child;
		if (!ref) return this.appendChild(child);
		if (child.nodeType === 11) {
			var kids = child.childNodes.slice();
			for (var i = 0; i < kids.length; i++) this.insertBefore(kids[i], ref);
			return child;
		}
		if (child.parentNode) child.parentNode.removeChild(child);
		var idx = this.childNodes.indexOf(ref);
		if (idx < 0) this.childNodes.push(child);
		else this.childNodes.splice(idx, 0, child);
		child.parentNode = this;
		onChildAttached(this, child);
		if (this._nnMOs && g.__nnNotifyChildList) g.__nnNotifyChildList(this, [child], []);
		return child;
	};

	Node.prototype.removeChild = function (child) {
		if (!child) return child;
		var idx = this.childNodes.indexOf(child);
		if (idx >= 0) this.childNodes.splice(idx, 1);
		if (child.parentNode === this) child.parentNode = null;
		if (idx >= 0 && this._nnMOs && g.__nnNotifyChildList) g.__nnNotifyChildList(this, [], [child]);
		return child;
	};

	Node.prototype.replaceChild = function (newChild, oldChild) {
		this.insertBefore(newChild, oldChild);
		return this.removeChild(oldChild);
	};

	Node.prototype.contains = function (other) {
		var c = other;
		while (c) {
			if (c === this) return true;
			c = c.parentNode;
		}
		return false;
	};

	Node.prototype.hasChildNodes = function () { return !!(this.childNodes && this.childNodes.length); };

	Node.prototype.cloneNode = function (deep) {
		if (this.nodeType === 3) return createTextNode(this._data || '');
		if (this.nodeType === 8) return createComment(this._data || '');
		if (this.nodeType === 11) {
			var f = createDocumentFragment();
			if (deep) for (var i = 0; i < this.childNodes.length; i++) f.appendChild(this.childNodes[i].cloneNode(true));
			return f;
		}
		var copy = createElement(this.tagName || 'DIV');
		if (this.id) copy.id = this.id;
		if (this._attrs) for (var k in this._attrs) copy.setAttribute(k, this._attrs[k]);
		if (this.dataset) for (var dk in this.dataset) copy.dataset[dk] = this.dataset[dk];
		var ctxt = this.style && this.style.cssText;
		if (ctxt) copy.style.cssText = ctxt;
		var cls = getAllClasses(this);
		for (var ci = 0; ci < cls.length; ci++) copy.classList.add(cls[ci]);
		if (deep) for (var j = 0; j < this.childNodes.length; j++) copy.appendChild(this.childNodes[j].cloneNode(true));
		return copy;
	};

	// --- Element ----------------------------------------------------------------
	function Element() { Node.call(this); }
	Element.prototype = Object.create(Node.prototype);
	Element.prototype.constructor = Element;

	function ensureClassArr(el) {
		var arr = el._classArr;
		if (arr) return arr;
		arr = [];
		var raw = el._rawClassName;
		if (raw) {
			var trimmed = raw.trim();
			if (trimmed) {
				if (trimmed.indexOf(' ') < 0 && trimmed.indexOf('\t') < 0) {
					arr.push(trimmed);
				} else {
					var parts = trimmed.split(/\s+/);
					for (var i = 0; i < parts.length; i++) if (parts[i]) arr.push(parts[i]);
				}
			}
		}
		el._classArr = arr;
		return arr;
	}

	function getAllClasses(el) {
		var arr = ensureClassArr(el);
		return arr.length ? arr.slice() : [];
	}

	/* Ultra-lean ClassList & StyleDecl: lazy _classArr parsing, zero dead C FFI crossings! */
	function ClassList(el) {
		this._el = el;
	}
	ClassList.prototype.add = function () {
		var el = this._el, arr = ensureClassArr(el);
		for (var i = 0; i < arguments.length; i++) {
			var raw = String(arguments[i] || '').trim();
			if (!raw) continue;
			if (raw.indexOf(' ') < 0 && raw.indexOf('\t') < 0) {
				if (arr.indexOf(raw) < 0) arr.push(raw);
			} else {
				var parts = raw.split(/\s+/);
				for (var j = 0; j < parts.length; j++) {
					var c = parts[j];
					if (c && arr.indexOf(c) < 0) arr.push(c);
				}
			}
		}
		el._rawClassName = undefined;
	};
	ClassList.prototype.remove = function () {
		var el = this._el, arr = ensureClassArr(el);
		if (arr.length === 0) return;
		var changed = false;
		for (var i = 0; i < arguments.length; i++) {
			var raw = String(arguments[i] || '').trim();
			if (!raw) continue;
			if (raw.indexOf(' ') < 0 && raw.indexOf('\t') < 0) {
				var idx0 = arr.indexOf(raw);
				if (idx0 >= 0) { arr.splice(idx0, 1); changed = true; }
			} else {
				var parts = raw.split(/\s+/);
				for (var j = 0; j < parts.length; j++) {
					var idx = arr.indexOf(parts[j]);
					if (idx >= 0) { arr.splice(idx, 1); changed = true; }
				}
			}
		}
		if (changed) el._rawClassName = undefined;
	};
	ClassList.prototype.toggle = function (c, force) {
		c = String(c);
		var has = this.contains(c);
		if (force === true) { if (!has) this.add(c); return true; }
		if (force === false) { if (has) this.remove(c); return false; }
		if (has) { this.remove(c); return false; }
		this.add(c); return true;
	};
	ClassList.prototype.contains = function (c) {
		var arr = ensureClassArr(this._el);
		if (arr.length === 0) return false;
		return arr.indexOf(String(c)) >= 0;
	};
	ClassList.prototype.replace = function (a, b) {
		if (!this.contains(a)) return false;
		this.remove(a); this.add(b); return true;
	};
	ClassList.prototype.item = function (i) { return ensureClassArr(this._el)[i] || null; };
	ClassList.prototype.forEach = function (fn, th) { ensureClassArr(this._el).forEach(fn, th); };
	ClassList.prototype.toString = function () { return ensureClassArr(this._el).join(' '); };
	Object.defineProperty(ClassList.prototype, 'length', {
		get: function () { return ensureClassArr(this._el).length; },
		configurable: true
	});
	ClassList.prototype[Symbol.iterator] = function () { return ensureClassArr(this._el)[Symbol.iterator](); };
	function makeClassList(el) { return new ClassList(el); }

	function StyleDecl() {
		this._map = null;
	}
	StyleDecl.prototype.setProperty = function (k, v) {
		var ck = camelCase(k);
		if (v == null || v === '') { if (this._map) delete this._map[k]; delete this[ck]; }
		else { var sv = String(v); if (!this._map) this._map = Object.create(null); this._map[k] = sv; this[ck] = sv; }
	};
	StyleDecl.prototype.getPropertyValue = function (k) { return (this._map && this._map[k]) || this[camelCase(k)] || ''; };
	StyleDecl.prototype.removeProperty = function (k) {
		var prev = this.getPropertyValue(k);
		if (this._map) delete this._map[k];
		delete this[camelCase(k)];
		return prev;
	};
	Object.defineProperty(StyleDecl.prototype, 'cssText', {
		get: function () {
			var parts = [];
			for (var k in this) {
				if (k !== '_map' && Object.prototype.hasOwnProperty.call(this, k) && typeof this[k] === 'string' && this[k].length) {
					parts.push(kebabCase(k) + ':' + this[k]);
				}
			}
			return parts.join(';');
		},
		set: function (v) {
			this._map = null;
			for (var sk in this) {
				if (sk !== '_map' && Object.prototype.hasOwnProperty.call(this, sk)) delete this[sk];
			}
			var s = String(v || '');
			if (!s) return;
			var decls = s.split(';');
			for (var i = 0; i < decls.length; i++) {
				var col = decls[i].indexOf(':');
				if (col > 0) this.setProperty(decls[i].slice(0, col).trim(), decls[i].slice(col + 1).trim());
			}
		},
		configurable: true
	});
	function makeStyleObject() { return new StyleDecl(); }
	function camelCase(s) { return String(s).replace(/-([a-z])/g, function (_, c) { return c.toUpperCase(); }); }
	function kebabCase(s) { return String(s).replace(/[A-Z]/g, function (c) { return '-' + c.toLowerCase(); }); }

	// Hoisted HTML parser constants (zero per-call RegExp/object allocation!)
	var HTML_VOID_TAGS = { BR: 1, HR: 1, IMG: 1, INPUT: 1, LINK: 1, META: 1, SOURCE: 1 };
	var HTML_TOK_RE = /<!--[\s\S]*?-->|<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>|<([a-zA-Z][a-zA-Z0-9-]*)([^>]*?)(\/?)>|([^<]+)/g;
	var HTML_ATTR_RE = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;

	function parseHtmlInto(parent, html) {
		var s = String(html == null ? '' : html);
		if (!s) return;
		if (s.indexOf('<') < 0) {
			parent.appendChild(createTextNode(s));
			return;
		}
		var stack = [parent];
		HTML_TOK_RE.lastIndex = 0;
		var m;
		while ((m = HTML_TOK_RE.exec(s)) !== null) {
			var top = stack[stack.length - 1];
			if (m[5] !== undefined) {
				top.appendChild(createTextNode(m[5]));
			} else if (m[1] !== undefined) {
				var closeTag = m[1].toUpperCase();
				for (var k = stack.length - 1; k > 0; k--) {
					if (stack[k].tagName === closeTag) { stack.length = k; break; }
				}
			} else if (m[2] !== undefined) {
				var tag = m[2].toUpperCase();
				var el = createElement(tag);
				var attrs = m[3];
				if (attrs) {
					HTML_ATTR_RE.lastIndex = 0;
					var am;
					while ((am = HTML_ATTR_RE.exec(attrs)) !== null) {
						var an = am[1], av = am[2] !== undefined ? am[2] : (am[3] !== undefined ? am[3] : (am[4] !== undefined ? am[4] : ''));
						el.setAttribute(an, av);
					}
				}
				top.appendChild(el);
				if (!m[4] && !HTML_VOID_TAGS[tag]) stack.push(el);
			}
		}
	}

	function serializeHtml(node) {
		if (node.nodeType === 3) return node._data || '';
		if (node.nodeType === 8) return '<!--' + (node._data || '') + '-->';
		if (node.nodeType !== 1) return '';
		var tag = (node.tagName || 'div').toLowerCase();
		var attrs = '';
		if (node.id) attrs += ' id="' + node.id + '"';
		var cstr = node.className;
		if (cstr) attrs += ' class="' + cstr + '"';
		var inner = '';
		for (var i = 0; i < node.childNodes.length; i++) inner += serializeHtml(node.childNodes[i]);
		return '<' + tag + attrs + '>' + inner + '</' + tag + '>';
	}

	/* Pre-compiled CSS selector cache: parses selector ONCE per query (0 regexes per visited DOM node!) */
	var _selCache = Object.create(null);
	var _selCacheCount = 0;

	function compileSimpleSelector(sel) {
		var s = sel.trim();
		if (!s || s === '*') return { any: true };
		var nots = null;
		if (s.indexOf(':not(') >= 0) {
			nots = [];
			var notRe = /:not\(([^)]+)\)/g, nm;
			while ((nm = notRe.exec(s)) !== null) nots.push(compileSimpleSelector(nm[1]));
			s = s.replace(/:not\([^)]+\)/g, '');
		}
		if (s.indexOf(':') >= 0) s = s.replace(/:[a-zA-Z-]+(\([^)]*\))?/g, '').trim();
		var attrs = null;
		if (s.indexOf('[') >= 0) {
			attrs = [];
			var attrRe = /\[([^\]]+)\]/g, am;
			while ((am = attrRe.exec(s)) !== null) {
				var expr = am[1].trim();
				var opm = /^([^\s~|^$*=]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?$/.exec(expr);
				if (!opm) return { never: true };
				var av = opm[3] !== undefined ? opm[3] : (opm[4] !== undefined ? opm[4] : (opm[5] || ''));
				attrs.push({ k: opm[1], op: opm[2] || '', v: av });
			}
			s = s.replace(/\[[^\]]+\]/g, '');
		}
		var tag = '', id = '', classes = null;
		var tokens = s ? s.match(/(?:^[a-zA-Z0-9_-]+|[#.][a-zA-Z0-9_-]+)/g) : null;
		if (tokens) {
			for (var i = 0; i < tokens.length; i++) {
				var tk = tokens[i];
				if (tk[0] === '#') id = tk.slice(1);
				else if (tk[0] === '.') { if (!classes) classes = []; classes.push(tk.slice(1)); }
				else tag = tk.toUpperCase();
			}
		}
		return { any: false, never: false, tag: tag, id: id, classes: classes, attrs: attrs, nots: nots };
	}

	function matchCompiledSimple(el, cs) {
		if (!el || el.nodeType !== 1) return false;
		if (cs.never) return false;
		if (cs.any) return true;
		if (cs.tag && el.tagName !== cs.tag) return false;
		if (cs.id && el.id !== cs.id) return false;
		if (cs.classes) {
			var arr = ensureClassArr(el);
			if (arr.length === 0) return false;
			for (var i = 0; i < cs.classes.length; i++) {
				if (arr.indexOf(cs.classes[i]) < 0) return false;
			}
		}
		if (cs.attrs) {
			for (var a = 0; a < cs.attrs.length; a++) {
				var at = cs.attrs[a];
				var curVal = el.getAttribute(at.k);
				if (curVal === null) return false;
				if (at.op) {
					var sv = String(curVal), av = at.v, op = at.op;
					if (op === '=') { if (sv !== av) return false; }
					else if (op === '^=') { if (!av || sv.indexOf(av) !== 0) return false; }
					else if (op === '$=') { if (!av || sv.length < av.length || sv.slice(-av.length) !== av) return false; }
					else if (op === '*=') { if (!av || sv.indexOf(av) < 0) return false; }
					else if (op === '~=') { if (!av || (' ' + sv + ' ').indexOf(' ' + av + ' ') < 0) return false; }
					else if (op === '|=') { if (sv !== av && sv.indexOf(av + '-') !== 0) return false; }
				}
			}
		}
		if (cs.nots) {
			for (var n = 0; n < cs.nots.length; n++) {
				if (matchCompiledSimple(el, cs.nots[n])) return false;
			}
		}
		return true;
	}

	function parseSelectorSteps(grp) {
		var steps = [];
		var cur = '';
		var comb = null;
		var brk = 0, par = 0, qt = '';
		for (var i = 0; i < grp.length; i++) {
			var ch = grp[i];
			if (qt) {
				cur += ch;
				if (ch === qt && grp[i - 1] !== '\\') qt = '';
				continue;
			}
			if (ch === '"' || ch === "'") { qt = ch; cur += ch; continue; }
			if (ch === '[') { brk++; cur += ch; continue; }
			if (ch === ']') { if (brk > 0) brk--; cur += ch; continue; }
			if (ch === '(') { par++; cur += ch; continue; }
			if (ch === ')') { if (par > 0) par--; cur += ch; continue; }
			if (brk === 0 && par === 0 && (ch === '>' || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r')) {
				if (cur) {
					steps.push({ cs: compileSimpleSelector(cur), comb: comb });
					cur = '';
					comb = (ch === '>') ? '>' : ' ';
				} else if (ch === '>') {
					comb = '>';
				}
				continue;
			}
			cur += ch;
		}
		if (cur) steps.push({ cs: compileSimpleSelector(cur), comb: comb });
		return steps;
	}

	function getCompiledSelector(selector) {
		var key = String(selector || '');
		var hit = _selCache[key];
		if (hit) return hit;
		var rawGroups = key.split(',');
		var compiled = [];
		for (var i = 0; i < rawGroups.length; i++) {
			var grp = rawGroups[i].trim();
			if (!grp) continue;
			var steps = parseSelectorSteps(grp);
			if (steps.length) compiled.push(steps);
		}
		if (_selCacheCount > 256) { _selCache = Object.create(null); _selCacheCount = 0; }
		_selCache[key] = compiled;
		_selCacheCount++;
		return compiled;
	}

	function matchSelectorChain(el, steps, idx) {
		if (!el || !matchCompiledSimple(el, steps[idx].cs)) return false;
		if (idx === 0) return true;
		var comb = steps[idx].comb;
		if (comb === '>') {
			return matchSelectorChain(el.parentElement, steps, idx - 1);
		}
		var p = el.parentElement;
		while (p) {
			if (matchSelectorChain(p, steps, idx - 1)) return true;
			p = p.parentElement;
		}
		return false;
	}

	function matchCompiledGroups(el, compiled) {
		for (var g_i = 0; g_i < compiled.length; g_i++) {
			var steps = compiled[g_i];
			if (matchSelectorChain(el, steps, steps.length - 1)) return true;
		}
		return false;
	}

	function matchesSelector(el, selector) {
		return matchCompiledGroups(el, getCompiledSelector(selector));
	}

	function queryAllIn(root, selector, firstOnly) {
		var out = [];
		var compiled = getCompiledSelector(selector);
		if (compiled.length === 0) return out;
		function walk(n) {
			var cn = n.childNodes;
			if (!cn) return false;
			for (var i = 0; i < cn.length; i++) {
				var c = cn[i];
				if (c.nodeType === 1) {
					if (matchCompiledGroups(c, compiled)) {
						out.push(c);
						if (firstOnly) return true;
					}
					if (walk(c)) return true;
				}
			}
			return false;
		}
		walk(root);
		return out;
	}

	Object.defineProperties(Element.prototype, {
		children: {
			get: function () {
				var out = [];
				for (var i = 0; i < this.childNodes.length; i++) {
					if (this.childNodes[i].nodeType === 1) out.push(this.childNodes[i]);
				}
				return out;
			}
		},
		childElementCount: {
			get: function () {
				var cn = this.childNodes, cnt = 0;
				for (var i = 0; i < cn.length; i++) if (cn[i].nodeType === 1) cnt++;
				return cnt;
			}
		},
		firstElementChild: {
			get: function () {
				var cn = this.childNodes;
				for (var i = 0; i < cn.length; i++) if (cn[i].nodeType === 1) return cn[i];
				return null;
			}
		},
		lastElementChild: {
			get: function () {
				var cn = this.childNodes;
				for (var i = cn.length - 1; i >= 0; i--) if (cn[i].nodeType === 1) return cn[i];
				return null;
			}
		},
		nextElementSibling: {
			get: function () {
				var s = this.nextSibling;
				while (s && s.nodeType !== 1) s = s.nextSibling;
				return s || null;
			}
		},
		previousElementSibling: {
			get: function () {
				var s = this.previousSibling;
				while (s && s.nodeType !== 1) s = s.previousSibling;
				return s || null;
			}
		},
		className: {
			get: function () { return this._rawClassName !== undefined ? this._rawClassName : (this._classArr ? this._classArr.join(' ') : ''); },
			set: function (v) {
				this._rawClassName = String(v == null ? '' : v);
				this._classArr = null;
			}
		},
		innerHTML: {
			get: function () {
				var out = '';
				for (var i = 0; i < this.childNodes.length; i++) out += serializeHtml(this.childNodes[i]);
				return out;
			},
			set: function (v) {
				clearChildren(this);
				parseHtmlInto(this, v);
			}
		},
		outerHTML: { get: function () { return serializeHtml(this); } },
		innerText: {
			get: function () { return this.textContent; },
			set: function (v) { this.textContent = v; }
		},
		offsetWidth: {
			get: function () {
				var w = this._style && this._style.width;
				if (typeof w === 'string' && w.length) {
					var n = parseFloat(w);
					if (!isNaN(n)) return w.indexOf('%') >= 0 ? Math.round(n * (this._nnW || 960) / 100) : n;
				}
				return this._nnW !== undefined ? this._nnW : 960;
			}
		},
		offsetHeight: {
			get: function () {
				var h = this._style && this._style.height;
				if (typeof h === 'string' && h.length) {
					var n = parseFloat(h);
					if (!isNaN(n)) return h.indexOf('%') >= 0 ? Math.round(n * (this._nnH || 544) / 100) : n;
				}
				return this._nnH !== undefined ? this._nnH : 544;
			}
		},
		clientWidth: { get: function () { return this.offsetWidth; } },
		clientHeight: { get: function () { return this.offsetHeight; } },
		scrollWidth: { get: function () { return this.offsetWidth; } },
		scrollHeight: { get: function () { return this.offsetHeight; } },
		offsetLeft: { get: function () { return (this._style && parseFloat(this._style.left)) || this._nnX || 0; } },
		offsetTop: { get: function () { return (this._style && parseFloat(this._style.top)) || this._nnY || 0; } },
		offsetParent: { get: function () { return this.parentElement; } },
		dataset: {
			get: function () {
				var d = this._dataset;
				if (!d) { d = Object.create(null); this._dataset = d; }
				return d;
			},
			set: function (v) { this._dataset = v; },
			configurable: true
		},
		style: {
			get: function () {
				var s = this._style;
				if (!s) { s = new StyleDecl(); this._style = s; }
				return s;
			},
			set: function (v) { this._style = v; },
			configurable: true
		},
		classList: {
			get: function () {
				var cl = this._classList;
				if (!cl) { cl = new ClassList(this); this._classList = cl; }
				return cl;
			},
			set: function (v) { this._classList = v; },
			configurable: true
		}
	});

	Element.prototype.remove = function () { if (this.parentNode) this.parentNode.removeChild(this); };
	Element.prototype.append = function () {
		for (var i = 0; i < arguments.length; i++) {
			var a = arguments[i];
			this.appendChild(typeof a === 'string' ? createTextNode(a) : a);
		}
	};
	Element.prototype.prepend = function () {
		var first = this.firstChild;
		for (var i = 0; i < arguments.length; i++) {
			var a = arguments[i];
			this.insertBefore(typeof a === 'string' ? createTextNode(a) : a, first);
		}
	};
	Element.prototype.before = function () {
		if (!this.parentNode) return;
		for (var i = 0; i < arguments.length; i++) {
			var a = arguments[i];
			this.parentNode.insertBefore(typeof a === 'string' ? createTextNode(a) : a, this);
		}
	};
	Element.prototype.after = function () {
		if (!this.parentNode) return;
		var next = this.nextSibling;
		for (var i = 0; i < arguments.length; i++) {
			var a = arguments[i];
			this.parentNode.insertBefore(typeof a === 'string' ? createTextNode(a) : a, next);
		}
	};
	Element.prototype.replaceWith = function () {
		if (!this.parentNode) return;
		this.before.apply(this, arguments);
		this.remove();
	};
	Element.prototype.setAttribute = function (k, v) {
		k = String(k);
		var sv = String(v);
		if (!this._attrs) this._attrs = Object.create(null);
		this._attrs[k] = sv;
		if (k === 'id') this.id = sv;
		else if (k === 'class') this.className = sv;
		else if (k === 'style') this.style.cssText = sv;
		else if (k.indexOf('data-') === 0) this.dataset[camelCase(k.slice(5))] = sv;
		else if (k === 'src' || k === 'href' || k === 'rel' || k === 'type' || k === 'value') this[k] = sv;
	};
	Element.prototype.getAttribute = function (k) {
		k = String(k);
		if (k === 'id') return this.id || null;
		if (k === 'class') return this.className || null;
		if (k.indexOf('data-') === 0) {
			var dk = camelCase(k.slice(5));
			return (this._dataset && dk in this._dataset) ? this._dataset[dk] : null;
		}
		return this._attrs && (k in this._attrs) ? this._attrs[k] : null;
	};
	Element.prototype.hasAttribute = function (k) { return this.getAttribute(k) !== null; };
	Element.prototype.removeAttribute = function (k) {
		k = String(k);
		if (this._attrs) delete this._attrs[k];
		if (k === 'id') this.id = '';
		else if (k === 'class') this.className = '';
		else if (k.indexOf('data-') === 0) delete this.dataset[camelCase(k.slice(5))];
	};
	Element.prototype.matches = function (sel) { return matchesSelector(this, sel); };
	Element.prototype.closest = function (sel) {
		var c = this;
		while (c && c.nodeType === 1) { if (matchesSelector(c, sel)) return c; c = c.parentElement; }
		return null;
	};
	Element.prototype.querySelector = function (sel) { var r = queryAllIn(this, sel, true); return r.length ? r[0] : null; };
	Element.prototype.querySelectorAll = function (sel) { return queryAllIn(this, sel, false); };
	Element.prototype.getElementsByClassName = function (cls) { return queryAllIn(this, '.' + String(cls).trim().split(/\s+/).join('.'), false); };
	Element.prototype.getElementsByTagName = function (tag) { return queryAllIn(this, String(tag), false); };
	Element.prototype.insertAdjacentHTML = function (pos, html) {
		var frag = createDocumentFragment();
		parseHtmlInto(frag, html);
		if (pos === 'beforeend') this.appendChild(frag);
		else if (pos === 'afterbegin') this.insertBefore(frag, this.firstChild);
		else if (pos === 'beforebegin' && this.parentNode) this.parentNode.insertBefore(frag, this);
		else if (pos === 'afterend' && this.parentNode) this.parentNode.insertBefore(frag, this.nextSibling);
	};
	Element.prototype.insertAdjacentElement = function (pos, el) {
		if (pos === 'beforeend') this.appendChild(el);
		else if (pos === 'afterbegin') this.insertBefore(el, this.firstChild);
		else if (pos === 'beforebegin' && this.parentNode) this.parentNode.insertBefore(el, this);
		else if (pos === 'afterend' && this.parentNode) this.parentNode.insertBefore(el, this.nextSibling);
		return el;
	};
	Element.prototype.focus = function () {};
	Element.prototype.blur = function () {};
	Element.prototype.select = function () {};
	Element.prototype.getBoundingClientRect = function () {
		var l = this.offsetLeft, t = this.offsetTop, w = this.offsetWidth, h = this.offsetHeight;
		return { left: l, top: t, x: l, y: t, width: w, height: h, right: l + w, bottom: t + h };
	};
	Element.prototype.focus = function () {};
	Element.prototype.blur = function () {};
	Element.prototype.click = function () {
		this.dispatchEvent(new Event('click', { bubbles: true, cancelable: true }));
	};
	Element.prototype.scrollIntoView = function () {};
	Element.prototype.animate = function () { return { finished: Promise.resolve(), cancel: function () {}, onfinish: null }; };

	// --- HTMLElement & HTMLDivElement -------------------------------------------
	function HTMLElement() { Element.call(this); }
	HTMLElement.prototype = Object.create(Element.prototype);
	HTMLElement.prototype.constructor = HTMLElement;

	function HTMLDivElement() {
		return createElement('DIV');
	}
	HTMLDivElement.prototype = Object.create(HTMLElement.prototype);
	HTMLDivElement.prototype.constructor = HTMLDivElement;
	Object.defineProperty(HTMLDivElement.prototype, Symbol.toStringTag, {
		value: 'HTMLDivElement',
		configurable: true
	});

	var TAG_TO_STRING = {
		TABLE: 'HTMLTableElement',
		TR: 'HTMLTableRowElement',
		TD: 'HTMLTableCellElement',
		TH: 'HTMLTableCellElement',
		BODY: 'HTMLBodyElement',
		HEAD: 'HTMLHeadElement',
		HTML: 'HTMLHtmlElement',
		SPAN: 'HTMLSpanElement',
		CANVAS: 'HTMLCanvasElement',
		IMG: 'HTMLImageElement',
		AUDIO: 'HTMLAudioElement',
		VIDEO: 'HTMLVideoElement',
		SCRIPT: 'HTMLScriptElement',
		STYLE: 'HTMLStyleElement',
		LINK: 'HTMLLinkElement',
		INPUT: 'HTMLInputElement',
		BUTTON: 'HTMLButtonElement',
		SELECT: 'HTMLSelectElement',
		TEXTAREA: 'HTMLTextAreaElement',
		A: 'HTMLAnchorElement',
		P: 'HTMLParagraphElement'
	};

	/* Shared prototype + cached VFS resolver for AUDIO/VIDEO elements:
	 * eliminates 3 Object.defineProperty + 8 closures + double vfs_exists + redundant setTimeout(300) per SFX! */
	var _audioRelCache = Object.create(null);
	var _audioRelCacheN = 0;
	var _AUDIO_EXT_RE = /\.(webm|wav|ogg)$/i;
	function resolveAudioRelCached(srcStr) {
		if (!srcStr) return '';
		if (srcStr in _audioRelCache) return _audioRelCache[srcStr];
		var rel = g.__nnToVfsRel ? g.__nnToVfsRel(srcStr) : srcStr;
		var found = '';
		if (rel && __nn.vfs_exists) {
			if (__nn.vfs_exists(rel)) found = rel;
			else if (_AUDIO_EXT_RE.test(rel)) {
				var mp3 = rel.replace(_AUDIO_EXT_RE, '.mp3');
				if (__nn.vfs_exists(mp3)) found = mp3;
			}
		}
		if (_audioRelCacheN > 1024) { _audioRelCache = Object.create(null); _audioRelCacheN = 0; }
		_audioRelCache[srcStr] = found;
		_audioRelCacheN++;
		return found;
	}
	var AudioElementProto = Object.create(HTMLDivElement.prototype);
	Object.defineProperties(AudioElementProto, {
		currentSrc: { get: function () { return this._asrc || ''; }, configurable: true, enumerable: true },
		volume: {
			get: function () { return this._avol; },
			set: function (v) {
				var nv = Number(v);
				if (isNaN(nv)) return;
				this._avol = Math.max(0, Math.min(1, nv));
				if (this._isBgm && !this.paused && typeof __nn.music_vol === 'function') {
					var bGain0 = (typeof g.__nnBgmGain === 'number') ? g.__nnBgmGain : 1.0;
					__nn.music_vol(Math.max(0, Math.min(255, Math.round(this._avol * bGain0 * 255))));
				}
			},
			configurable: true, enumerable: true
		},
		src: {
			get: function () { return this._asrc || ''; },
			set: function (v) {
				var nextSrc = String(v || '');
				if (this._isBgm && !this.paused && !nextSrc && typeof __nn.music_stop === 'function') {
					__nn.music_stop();
				}
				this.paused = true;
				this._asrc = nextSrc;
				this._resolvedRel = undefined;
				if (!nextSrc) { this._isBgm = false; return; }
				var self = this;
				var expectedSrc = nextSrc;
				Promise.resolve().then(function () {
					if (self._asrc !== expectedSrc) return;
					var rel = resolveAudioRelCached(expectedSrc);
					self._resolvedRel = rel;
					if (rel) {
						if (self._listeners && self._listeners.canplay || typeof self.oncanplay === 'function') {
							self.dispatchEvent(new Event('canplay'));
						}
						if (self.autoplay && self.paused) self.play();
					} else if (self._listeners && self._listeners.error || typeof self.onerror === 'function') {
						self.dispatchEvent(new Event('error'));
					}
				});
			},
			configurable: true, enumerable: true
		}
	});
	AudioElementProto.play = function () {
		if (!this.paused) return Promise.resolve();
		this.paused = false;
		var played = false;
		var rel = this._resolvedRel !== undefined ? this._resolvedRel : (this._asrc ? resolveAudioRelCached(this._asrc) : '');
		this._resolvedRel = rel;
		this._isBgm = !!(this.loop || (rel && rel.indexOf('audio/background/') === 0));
		if (rel && __nn.audio_play) {
			var bGain = (typeof g.__nnBgmGain === 'number') ? g.__nnBgmGain : 1.0;
			var sGain = (typeof g.__nnSfxGain === 'number') ? g.__nnSfxGain : 1.0;
			var gain = this._isBgm ? bGain : sGain;
			var vol = Math.max(0, Math.min(255, Math.round(this._avol * gain * 255)));
			if (vol > 0) {
				if (this._isBgm) __nn.music_play(rel, vol);
				else __nn.audio_play(rel, 0, vol);
				played = true;
				this.played = { length: 1 };
				g.__nnAudioPlays = (g.__nnAudioPlays | 0) + 1;
			} else if (this._isBgm && typeof __nn.music_stop === 'function') {
				__nn.music_stop();
			}
		}
		if (played) {
			if ((this._listeners && this._listeners.play) || typeof this.onplay === 'function') {
				this.dispatchEvent(new Event('play'));
			}
			if (!this._isBgm) {
				var hasEnded = !!((this._listeners && this._listeners.ended && this._listeners.ended.length) || typeof this.onended === 'function');
				if (hasEnded) {
					var self = this;
					setTimeout(function () {
						self.paused = true;
						self.dispatchEvent(new Event('ended'));
					}, 300);
				} else {
					this.paused = true;
				}
			}
		} else {
			this.paused = true;
		}
		return Promise.resolve();
	};
	AudioElementProto.pause = function () {
		var wasPlaying = !this.paused;
		this.paused = true;
		if (wasPlaying && this._isBgm && typeof __nn.music_stop === 'function') {
			__nn.music_stop();
		}
	};
	AudioElementProto.load = function () {};
	AudioElementProto.canPlayType = function () { return 'probably'; };

	function createElement(tag) {
		var t = String(tag || 'DIV').toUpperCase();
		/* Pure JS Object.create(...) + lazy style/dataset/classList/_attrs/_listeners:
		 * eliminates C malloc/finalizer + QuickJS setPrototypeOf shape mutations + 7 unused objects per node! */
		var el = Object.create((t === 'AUDIO' || t === 'VIDEO') ? AudioElementProto : HTMLDivElement.prototype);
		if (TAG_TO_STRING[t]) {
			Object.defineProperty(el, Symbol.toStringTag, { value: TAG_TO_STRING[t], configurable: true });
		}
		el.nodeType = 1;
		el.tagName = t;
		el.nodeName = t;
		el.id = '';
		el.childNodes = [];
		el.parentNode = null;
		el.ownerDocument = g.document;
		el._classArr = null;
		el._classList = null;
		el._dataset = null;
		el._style = null;
		el._attrs = null;
		el._listeners = null;
		el._rawClassName = '';
		if (t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT') el.value = '';
		el.scrollTop = 0;
		el.scrollLeft = 0;
		el.tabIndex = -1;

		if (t === 'STYLE') {
			el.sheet = {
				cssRules: [],
				rules: [],
				insertRule: function (rule, idx) {
					var i = idx !== undefined ? idx : this.cssRules.length;
					this.cssRules.splice(i, 0, { cssText: String(rule) });
					return i;
				},
				deleteRule: function (idx) { this.cssRules.splice(idx, 1); }
			};
		} else if (t === 'CANVAS') {
			el.width = 300;
			el.height = 150;
			el.getContext = function () {
				return {
					canvas: el,
					fillStyle: '#000', strokeStyle: '#000', font: '16px sans-serif',
					lineWidth: 1, globalAlpha: 1, textAlign: 'left', textBaseline: 'alphabetic',
					save: function () {}, restore: function () {}, scale: function () {},
					translate: function () {}, rotate: function () {}, transform: function () {},
					setTransform: function () {}, clearRect: function () {}, fillRect: function () {},
					strokeRect: function () {}, beginPath: function () {}, closePath: function () {},
					moveTo: function () {}, lineTo: function () {}, arc: function () {},
					quadraticCurveTo: function () {}, bezierCurveTo: function () {}, rect: function () {},
					fill: function () {}, stroke: function () {}, clip: function () {},
					drawImage: function () {}, fillText: function () {}, strokeText: function () {},
					measureText: function (txt) { return { width: String(txt || '').length * 14 }; },
					createLinearGradient: function () { return { addColorStop: function () {} }; },
					createRadialGradient: function () { return { addColorStop: function () {} }; },
					getImageData: function (x, y, w, h) { return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }; },
					putImageData: function () {}
				};
			};
			el.toDataURL = function () { return 'data:image/png;base64,'; };
		} else if (t === 'AUDIO' || t === 'VIDEO') {
			el._asrc = '';
			el._resolvedRel = undefined;
			el._avol = 1;
			el._isBgm = false;
			el.paused = true;
			el.currentTime = 0;
			el.duration = 0;
			el.loop = false;
			el.autoplay = false;
			el.played = { length: 0 };
		} else if (t === 'IMG') {
			var _src = '';
			el.complete = false;
			el.naturalWidth = 0;
			el.naturalHeight = 0;
			Object.defineProperty(el, 'src', {
				get: function () { return _src; },
				set: function (v) {
					_src = String(v || '');
					var rel = g.__nnToVfsRel ? g.__nnToVfsRel(_src) : _src;
					var exists = rel && __nn.vfs_exists(rel);
					el.complete = true;
					Promise.resolve().then(function () {
						el.dispatchEvent(new Event(exists ? 'load' : 'error'));
					});
				}
			});
		}
		return el;
	}

	function createTextNode(data) {
		var n = Object.create(Node.prototype);
		n.nodeType = 3;
		n.nodeName = '#text';
		n._data = String(data == null ? '' : data);
		n.childNodes = [];
		n.parentNode = null;
		n.ownerDocument = g.document;
		return n;
	}

	function createComment(data) {
		var n = Object.create(Node.prototype);
		n.nodeType = 8;
		n.nodeName = '#comment';
		n._data = String(data == null ? '' : data);
		n.childNodes = [];
		n.parentNode = null;
		n.ownerDocument = g.document;
		return n;
	}

	function createDocumentFragment() {
		var f = Object.create(Node.prototype);
		Object.defineProperty(f, Symbol.toStringTag, { value: 'DocumentFragment', configurable: true });
		f.nodeType = 11;
		f.nodeName = '#document-fragment';
		f.childNodes = [];
		f.parentNode = null;
		f.ownerDocument = g.document;
		f.querySelector = Element.prototype.querySelector;
		f.querySelectorAll = Element.prototype.querySelectorAll;
		return f;
	}

	g.Node = Node;
	g.Element = Element;
	g.HTMLElement = HTMLElement;
	g.HTMLDivElement = HTMLDivElement;
	g.HTMLSpanElement = g.HTMLCanvasElement = g.HTMLScriptElement = g.HTMLLinkElement =
	g.HTMLStyleElement = g.HTMLImageElement = g.HTMLInputElement = g.HTMLButtonElement =
	g.HTMLSelectElement = g.HTMLTextAreaElement = g.HTMLAudioElement = g.HTMLVideoElement =
	g.HTMLTableElement = g.HTMLTableRowElement = g.HTMLTableCellElement = g.HTMLAnchorElement =
	g.HTMLParagraphElement = g.HTMLUListElement = g.HTMLLIElement = g.HTMLHeadingElement =
	g.HTMLFormElement = g.HTMLLabelElement = g.HTMLOptionElement = g.HTMLIFrameElement =
	g.SVGElement = HTMLDivElement;
	g.DocumentFragment = createDocumentFragment;
	g.Image = function () { return createElement('IMG'); };
	g.Audio = function (src) { var a = createElement('AUDIO'); if (src) a.src = src; return a; };
	g.DOMParser = function () {
		this.parseFromString = function (str) {
			var doc = createElement('HTML');
			var body = createElement('BODY');
			doc.body = body;
			doc.appendChild(body);
			parseHtmlInto(body, str);
			return doc;
		};
	};

	// --- document ---------------------------------------------------------------
	var doc = Object.create(Node.prototype);
	doc.nodeType = 9;
	doc.nodeName = '#document';
	doc._listeners = Object.create(null);
	doc.childNodes = [];
	doc.parentNode = null;
	doc.baseURI = 'app://noname/';
	doc.URL = 'app://noname/index.html';
	doc.readyState = 'complete';
	doc.visibilityState = 'visible';
	doc.hidden = false;
	doc.title = '无名杀 PS Vita';
	doc.cookie = '';
	doc.ontouchstart = null; // Makes ("ontouchstart" in document) === true for mobile landscape mode!
	doc.styleSheets = [];
	doc.fonts = { ready: Promise.resolve(), add: function () {}, load: function () { return Promise.resolve([]); } };
	doc.createElement = function (tag) { return createElement(tag); };
	doc.createElementNS = function (ns, tag) { return createElement(tag); };
	doc.createTextNode = createTextNode;
	doc.createComment = createComment;
	doc.createDocumentFragment = createDocumentFragment;
	doc.getElementById = function (id) {
		var r = queryAllIn(doc.documentElement, '#' + String(id), true);
		return r.length ? r[0] : null;
	};
	doc.querySelector = function (sel) { return doc.documentElement.querySelector(sel); };
	doc.querySelectorAll = function (sel) { return doc.documentElement.querySelectorAll(sel); };
	doc.getElementsByClassName = function (c) { return doc.documentElement.getElementsByClassName(c); };
	doc.getElementsByTagName = function (t) { return doc.documentElement.getElementsByTagName(t); };
	doc.execCommand = function () { return false; };
	g.document = doc;

	var htmlEl = createElement('HTML');
	var headEl = createElement('HEAD');
	var bodyEl = createElement('BODY');
	htmlEl.appendChild(headEl);
	htmlEl.appendChild(bodyEl);
	doc.documentElement = htmlEl;
	doc.head = headEl;
	doc.body = bodyEl;
	doc.childNodes.push(htmlEl);
	htmlEl.parentNode = doc;
	g.Document = function () {};

	// Custom Elements registry (used by noname/library/poptip.js)
	var customEls = Object.create(null);
	g.customElements = {
		define: function (name, ctor) { customEls[String(name).toLowerCase()] = ctor; },
		get: function (name) { return customEls[String(name).toLowerCase()]; },
		whenDefined: function (name) { return Promise.resolve(customEls[String(name).toLowerCase()]); }
	};
})(globalThis);

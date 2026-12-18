// POSIX path shim compatible with path-browserify-esm
export var sep = '/';
export var delimiter = ':';

export function normalize(path) {
	if (!path) return '.';
	var isAbs = path[0] === '/';
	var trailing = path[path.length - 1] === '/';
	var parts = path.split('/');
	var out = [];
	for (var i = 0; i < parts.length; i++) {
		var p = parts[i];
		if (!p || p === '.') continue;
		if (p === '..') {
			if (out.length && out[out.length - 1] !== '..') out.pop();
			else if (!isAbs) out.push('..');
		} else {
			out.push(p);
		}
	}
	var res = (isAbs ? '/' : '') + out.join('/');
	if (!res) res = isAbs ? '/' : '.';
	if (trailing && res[res.length - 1] !== '/') res += '/';
	return res;
}

export function join() {
	var parts = [];
	for (var i = 0; i < arguments.length; i++) {
		var a = arguments[i];
		if (a) parts.push(String(a));
	}
	return parts.length ? normalize(parts.join('/')) : '.';
}

export function resolve() {
	var acc = '';
	for (var i = arguments.length - 1; i >= 0; i--) {
		var p = arguments[i];
		if (!p) continue;
		acc = acc ? (p + '/' + acc) : String(p);
		if (p[0] === '/') break;
	}
	return normalize(acc || '/');
}

export function dirname(path) {
	if (!path) return '.';
	var s = String(path).replace(/\/+$/, '');
	var idx = s.lastIndexOf('/');
	if (idx < 0) return '.';
	if (idx === 0) return '/';
	return s.slice(0, idx);
}

export function basename(path, ext) {
	var s = String(path || '').replace(/\/+$/, '');
	var idx = s.lastIndexOf('/');
	var base = idx >= 0 ? s.slice(idx + 1) : s;
	if (ext && base.endsWith(ext)) base = base.slice(0, base.length - ext.length);
	return base;
}

export function extname(path) {
	var base = basename(path);
	var idx = base.lastIndexOf('.');
	return idx > 0 ? base.slice(idx) : '';
}

export function isAbsolute(path) { return !!path && String(path)[0] === '/'; }

export function relative(from, to) {
	var f = resolve(from).split('/').filter(Boolean);
	var t = resolve(to).split('/').filter(Boolean);
	var i = 0;
	while (i < f.length && i < t.length && f[i] === t[i]) i++;
	var up = [];
	for (var j = i; j < f.length; j++) up.push('..');
	return up.concat(t.slice(i)).join('/') || '.';
}

var pathApi = { sep, delimiter, normalize, join, resolve, dirname, basename, extname, isAbsolute, relative };
pathApi.posix = pathApi;
export default pathApi;

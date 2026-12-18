// Lightweight pinyin-pro shim (supports pinyin, customPinyin, addDict, removeDict, match)
var customMap = Object.create(null);

export function customPinyin(dict) {
	if (!dict || typeof dict !== 'object') return;
	for (var k in dict) {
		if (Object.prototype.hasOwnProperty.call(dict, k)) customMap[k] = dict[k];
	}
}

export function addDict(dict) {
	customPinyin(dict);
}

export function removeDict() {}

export function pinyin(text, opts) {
	var s = String(text || '');
	var out = [];
	for (var i = 0; i < s.length; i++) {
		var ch = s[i];
		out.push(customMap[ch] || ch);
	}
	if (opts && opts.type === 'array') return out;
	return out.join(opts && opts.separator !== undefined ? opts.separator : ' ');
}

export function match() { return null; }

export default { pinyin, customPinyin, addDict, removeDict, match };

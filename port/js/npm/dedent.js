// Minimal spec-compliant dedent template tag
export default function dedent(strings) {
	var raw = typeof strings === 'string' ? [strings] : (strings.raw || strings);
	var result = '';
	for (var i = 0; i < raw.length; i++) {
		result += raw[i].replace(/\\\n[ \t]*/g, '').replace(/\\`/g, '`');
		if (i + 1 < arguments.length) result += arguments[i + 1];
	}
	var lines = result.split('\n');
	var mindent = null;
	for (var j = 0; j < lines.length; j++) {
		var m = lines[j].match(/^(\s+)\S+/);
		if (m) {
			var indent = m[1].length;
			mindent = mindent === null ? indent : Math.min(mindent, indent);
		}
	}
	if (mindent !== null) {
		result = lines.map(function (l) { return l[0] === ' ' || l[0] === '\t' ? l.slice(mindent) : l; }).join('\n');
	}
	return result.trim().replace(/\\n/g, '\n');
}

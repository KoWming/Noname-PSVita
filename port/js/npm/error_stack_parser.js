import StackFrame from './stackframe.js';

export default {
	parse: function (err) {
		var st = err && err.stack ? String(err.stack) : '';
		var lines = st.split('\n');
		var out = [];
		for (var i = 0; i < lines.length; i++) {
			var line = lines[i].trim();
			if (!line) continue;
			var m = /at\s+(?:([^\s(]+)\s+\()?([^():]+):(\d+)(?::(\d+))?\)?/.exec(line);
			if (m) {
				out.push(new StackFrame({
					functionName: m[1] || '',
					fileName: m[2] || '',
					lineNumber: parseInt(m[3], 10) || 0,
					columnNumber: parseInt(m[4], 10) || 0,
					source: line
				}));
			}
		}
		return out;
	}
};

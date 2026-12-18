export default class StackFrame {
	constructor(o) {
		o = o || {};
		this.functionName = o.functionName || '';
		this.fileName = o.fileName || '';
		this.lineNumber = o.lineNumber || 0;
		this.columnNumber = o.columnNumber || 0;
		this.source = o.source || '';
	}
	toString() {
		return (this.functionName || '<anonymous>') + '@' + this.fileName + ':' + this.lineNumber + ':' + this.columnNumber;
	}
}

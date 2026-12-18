// Lightweight JSZip stub for Noname export/import helpers
export default class JSZip {
	constructor() { this.files = Object.create(null); }
	file(name, data) {
		if (arguments.length === 1) return this.files[name] || null;
		this.files[name] = { name, data, async: function () { return Promise.resolve(data); } };
		return this;
	}
	folder() { return this; }
	remove(name) { delete this.files[name]; return this; }
	async generateAsync() { return new Uint8Array(0); }
	async loadAsync() { return this; }
	static async loadAsync() { return new JSZip(); }
}

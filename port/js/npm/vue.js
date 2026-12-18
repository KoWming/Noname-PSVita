// Lightweight Vue 3 runtime shim for Noname splash & optional config menus
export function ref(v) { return { value: v, __v_isRef: true }; }
export function reactive(o) { return o && typeof o === 'object' ? o : {}; }
export function isReactive() { return false; }
export function toRaw(o) { return o; }
export function computed(fn) { return { get value() { return typeof fn === 'function' ? fn() : fn.get(); } }; }
export function watch() { return function () {}; }
export function onMounted(fn) { if (typeof fn === 'function') Promise.resolve().then(fn); }
export function nextTick(fn) { return Promise.resolve().then(fn); }
export function defineComponent(o) { return o; }
export function h() { return {}; }
export function createApp(rootComponent, rootProps) {
	return {
		component: function () { return this; },
		directive: function () { return this; },
		provide: function () { return this; },
		use: function () { return this; },
		mount: function (el) {
			if (rootComponent && typeof rootComponent.setup === 'function') {
				try { rootComponent.setup(rootProps || {}, { emit: function () {} }); } catch (e) {}
			}
			return { $el: el };
		},
		unmount: function () {}
	};
}
export default { createApp, ref, reactive, isReactive, toRaw, computed, watch, onMounted, nextTick, defineComponent, h };

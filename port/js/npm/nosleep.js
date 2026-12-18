// NoSleep shim backed by PS Vita scePowerKernelTick (nn_platform_power_tick)
export default class NoSleep {
	constructor() { this.isEnabled = false; }
	enable() { this.isEnabled = true; if (globalThis.__nn && __nn.power_tick) __nn.power_tick(); return Promise.resolve(); }
	disable() { this.isEnabled = false; }
}

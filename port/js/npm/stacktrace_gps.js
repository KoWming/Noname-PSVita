export default class StackTraceGPS {
	pinpoint(frame) { return Promise.resolve(frame); }
	mappedLocation(frame) { return Promise.resolve(frame); }
	findFunctionName(frame) { return Promise.resolve(frame); }
}

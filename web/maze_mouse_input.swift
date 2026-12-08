import Foundation
import IOKit
import IOKit.hid

// Raw HID values keep the device identity that the desktop cursor discards.
func emit(_ event: [String: Any]) {
    guard var data = try? JSONSerialization.data(withJSONObject: event) else { return }
    data.append(0x0a)
    FileHandle.standardOutput.write(data)
}

func deviceID(_ device: IOHIDDevice) -> String? {
    var id: UInt64 = 0
    guard IORegistryEntryGetRegistryEntryID(IOHIDDeviceGetService(device), &id) == KERN_SUCCESS else {
        return nil
    }
    return String(id)
}

if IOHIDCheckAccess(kIOHIDRequestTypeListenEvent) != kIOHIDAccessTypeGranted {
    if !IOHIDRequestAccess(kIOHIDRequestTypeListenEvent) {
        emit(["status": "Allow Input Monitoring for the launcher in System Settings, then relaunch."])
        exit(1)
    }
}

var deviceIDs: [UnsafeMutableRawPointer: String] = [:]

let manager = IOHIDManagerCreate(kCFAllocatorDefault, IOOptionBits(kIOHIDOptionsTypeNone))
IOHIDManagerSetDeviceMatching(manager, [
    kIOHIDDeviceUsagePageKey: kHIDPage_GenericDesktop,
    kIOHIDDeviceUsageKey: kHIDUsage_GD_Mouse,
] as CFDictionary)
IOHIDManagerRegisterDeviceMatchingCallback(manager, { _, result, _, device in
    guard result == KERN_SUCCESS, let id = deviceID(device) else { return }
    deviceIDs[Unmanaged.passUnretained(device).toOpaque()] = id
    let name = IOHIDDeviceGetProperty(device, kIOHIDProductKey as CFString) as? String ?? "Mouse"
    emit(["device": id, "name": name])
}, nil)
IOHIDManagerRegisterDeviceRemovalCallback(manager, { _, _, _, device in
    guard let id = deviceIDs.removeValue(forKey: Unmanaged.passUnretained(device).toOpaque()) else { return }
    emit(["removed": id])
}, nil)
IOHIDManagerRegisterInputValueCallback(manager, { _, result, _, value in
    guard result == KERN_SUCCESS else { return }
    let element = IOHIDValueGetElement(value)
    let page = IOHIDElementGetUsagePage(element), usage = IOHIDElementGetUsage(element)
    let amount = IOHIDValueGetIntegerValue(value)
    let kind: String
    if page == kHIDPage_GenericDesktop && IOHIDElementIsRelative(element) {
        if usage == kHIDUsage_GD_X { kind = "x" }
        else if usage == kHIDUsage_GD_Y { kind = "y" }
        else { return }
    } else if page == kHIDPage_Button && (usage == 1 || usage == 2) {
        kind = usage == 1 ? (amount == 0 ? "release" : "click") : (amount == 0 ? "unguard" : "guard")
    } else {
        return
    }
    let device = IOHIDElementGetDevice(element)
    guard let id = deviceIDs[Unmanaged.passUnretained(device).toOpaque()] else { return }
    emit(["input": id, "kind": kind, "value": amount])
}, nil)
IOHIDManagerScheduleWithRunLoop(manager, CFRunLoopGetCurrent(), CFRunLoopMode.defaultMode.rawValue)
guard IOHIDManagerOpen(manager, IOOptionBits(kIOHIDOptionsTypeNone)) == KERN_SUCCESS else {
    emit(["status": "macOS could not open the mice. Check Input Monitoring and relaunch."])
    exit(1)
}
emit(["status": "ready"])
CFRunLoopRun()

// Renders ios/design/app-icon.svg to an opaque 1024x1024 PNG.
//
//   swift render-app-icon.swift <svg> <out.png> light|dark|tinted
//
// Uses AppKit's built-in SVG support, so nothing needs installing on a Mac.
// The bitmap has no alpha channel: App Store Connect rejects an icon with
// transparency, and an opaque context makes that impossible rather than
// something to remember.
import AppKit
import CoreGraphics

let args = CommandLine.arguments
guard args.count == 4, ["light", "dark", "tinted"].contains(args[3]) else {
    FileHandle.standardError.write("usage: render-app-icon.swift <svg> <out.png> light|dark|tinted\n".data(using: .utf8)!)
    exit(2)
}
let (svgPath, outPath, variant) = (args[1], args[2], args[3])
let side = 1024

var svg = try String(contentsOfFile: svgPath, encoding: .utf8)
// The dark and tinted icons sit on a dark field, as iOS expects, so only the
// two background stops change; the gumdrop stays the same drawing.
let field: [String: (String, String)] = [
    "dark": ("#1A1517", "#3A2630"),   // the theme's dark bg and accentWash
    "tinted": ("#000000", "#000000"), // iOS tints luminance; black is "none"
]
if let (top, bottom) = field[variant] {
    for (from, to) in [("#FBF7F5", top), ("#F5DCE5", bottom)] {
        guard svg.contains(from) else {
            FileHandle.standardError.write("\(svgPath) has no \(from) background stop\n".data(using: .utf8)!)
            exit(1)
        }
        svg = svg.replacingOccurrences(of: from, with: to)
    }
}

guard let image = NSImage(data: Data(svg.utf8)) else {
    FileHandle.standardError.write("AppKit could not read \(svgPath) as SVG\n".data(using: .utf8)!)
    exit(1)
}

func draw(into ctx: CGContext) {
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false)
    image.draw(in: NSRect(x: 0, y: 0, width: side, height: side))
    NSGraphicsContext.restoreGraphicsState()
}

let srgb = CGColorSpace(name: CGColorSpace.sRGB)!
let rgb = CGContext(data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0,
                    space: srgb, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
draw(into: rgb)
if variant == "tinted" {
    // iOS colours the tinted icon from its luminance, so flatten it to grey
    // and copy it back into RGB (an RGB PNG is what every other slot holds).
    // AppKit draws SVG into a grey context as nothing at all, hence the trip
    // through RGB first.
    let gray = CGContext(data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0,
                         space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
    let full = CGRect(x: 0, y: 0, width: side, height: side)
    gray.draw(rgb.makeImage()!, in: full)
    rgb.draw(gray.makeImage()!, in: full)
}

let rep = NSBitmapImageRep(cgImage: rgb.makeImage()!)
guard let png = rep.representation(using: .png, properties: [:]) else { exit(1) }
try png.write(to: URL(fileURLWithPath: outPath))

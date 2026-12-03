// cp-ocr: on-device text recognition with Apple Vision. Prints: y \t x \t height \t confidence \t text
import Foundation
import Vision
import AppKit

guard CommandLine.arguments.count > 1,
      let img = NSImage(contentsOfFile: CommandLine.arguments[1]),
      let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
  FileHandle.standardError.write("cannot read image\n".data(using: .utf8)!); exit(2)
}
let req = VNRecognizeTextRequest()
req.recognitionLevel = .accurate
req.usesLanguageCorrection = false // keep drug names, units and numbers as written
do { try VNImageRequestHandler(cgImage: cg, options: [:]).perform([req]) } catch {
  FileHandle.standardError.write("ocr failed: \(error)\n".data(using: .utf8)!); exit(3)
}
for o in req.results ?? [] {
  guard let t = o.topCandidates(1).first else { continue }
  let b = o.boundingBox
  print(String(format: "%.4f\t%.4f\t%.4f\t%.2f\t%.4f\t", b.midY, b.minX, b.height, t.confidence, b.width) + t.string.replacingOccurrences(of: "\t", with: " "))
}

// garmin-graf-skjermtid: kopierer macOS sin app-bruk (Biome-strømmen App.InFocus)
// til en mappe i repoet, slik at garmin-graf kan lese den uten Full disktilgang.
//
// Programmet gjør bare dette. Det er dette programmet – ikke terminalen – som får
// Full disktilgang, og det kjøres av launchd (se installer.sh).
//
// Bruk: garmin-graf-skjermtid <målmappe>
// Kopierer  ~/Library/Biome/streams/restricted/App.InFocus/local/*       → <mål>/local/
//           ~/Library/Biome/streams/restricted/App.InFocus/remote/<id>/* → <mål>/<id>/
// Slettemerker (tombstone) hoppes over. Eksisterende kopier beholdes, så historikk
// blir liggende selv om macOS sletter de gamle filene.
import Foundation

let fm = FileManager.default
guard CommandLine.arguments.count == 2 else {
    FileHandle.standardError.write("Bruk: garmin-graf-skjermtid <målmappe>\n".data(using: .utf8)!)
    exit(2)
}
let dest = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let stream = fm.homeDirectoryForCurrentUser
    .appendingPathComponent("Library/Biome/streams/restricted/App.InFocus", isDirectory: true)

var sources: [(URL, String)] = [(stream.appendingPathComponent("local"), "local")]
do {
    for id in try fm.contentsOfDirectory(atPath: stream.appendingPathComponent("remote").path) {
        sources.append((stream.appendingPathComponent("remote/\(id)"), id))
    }
} catch {
    FileHandle.standardError.write("Ingen tilgang til \(stream.path): \(error.localizedDescription)\n".data(using: .utf8)!)
    exit(1)
}

var copied = 0
for (src, name) in sources {
    guard let files = try? fm.contentsOfDirectory(atPath: src.path) else { continue }
    let target = dest.appendingPathComponent(name, isDirectory: true)
    for file in files where file.first?.isNumber == true {
        let from = src.appendingPathComponent(file)
        let to = target.appendingPathComponent(file)
        guard let data = try? Data(contentsOf: from), data.starts(with: Array("SEGB".utf8)) else { continue }
        if let old = try? Data(contentsOf: to), old == data { continue }
        try? fm.createDirectory(at: target, withIntermediateDirectories: true,
                                attributes: [.posixPermissions: 0o700])
        if (try? data.write(to: to, options: .atomic)) != nil { copied += 1 }
    }
}
print("garmin-graf-skjermtid: \(copied) filer oppdatert i \(dest.path)")

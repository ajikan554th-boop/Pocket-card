// Photo Pack - server lokal kecil untuk gacha simulator.
// Hanya memakai library standar Go. Build ulang: lihat BACA-SAYA.md
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"
)

var imgExt = map[string]bool{
	".jpg": true, ".jpeg": true, ".png": true, ".webp": true,
	".gif": true, ".avif": true, ".bmp": true, ".svg": true,
}

type cardInfo struct {
	ID    string `json:"id"`
	URL   string `json:"url"`
	Mtime int64  `json:"mtime"`
}

func findBase() string {
	if exe, err := os.Executable(); err == nil {
		d := filepath.Dir(exe)
		if st, e := os.Stat(filepath.Join(d, "web")); e == nil && st.IsDir() {
			return d
		}
	}
	wd, _ := os.Getwd()
	return wd
}

func hostOK(r *http.Request) bool {
	h := r.Host
	if i := strings.LastIndex(h, ":"); i >= 0 {
		h = h[:i]
	}
	return h == "127.0.0.1" || h == "localhost"
}

func noCache(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		h.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, v interface{}) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(v)
}

func main() {
	port := flag.Int("port", 8765, "port server")
	noBrowser := flag.Bool("no-browser", false, "jangan buka browser otomatis")
	flag.Parse()

	base := findBase()
	webDir := filepath.Join(base, "web")
	cardsDir := filepath.Join(base, "cards")
	savePath := filepath.Join(base, "save.json")
	configPath := filepath.Join(base, "config.json")
	os.MkdirAll(cardsDir, 0o755)

	mux := http.NewServeMux()

	mux.HandleFunc("/api/cards", func(w http.ResponseWriter, r *http.Request) {
		list := []cardInfo{}
		hasMeta := false
		filepath.WalkDir(cardsDir, func(p string, d os.DirEntry, err error) error {
			if err != nil {
				return nil
			}
			name := d.Name()
			if d.IsDir() {
				if p != cardsDir && (strings.HasPrefix(name, ".") || strings.HasPrefix(name, "_")) {
					return filepath.SkipDir
				}
				return nil
			}
			rel, e := filepath.Rel(cardsDir, p)
			if e != nil {
				return nil
			}
			id := filepath.ToSlash(rel)
			if strings.EqualFold(id, "cards.json") {
				hasMeta = true
				return nil
			}
			if strings.HasPrefix(name, ".") || strings.HasPrefix(name, "_") {
				return nil
			}
			if !imgExt[strings.ToLower(filepath.Ext(name))] {
				return nil
			}
			var mt int64
			if info, e := d.Info(); e == nil {
				mt = info.ModTime().Unix()
			}
			u := &url.URL{Path: "/cards/" + id}
			list = append(list, cardInfo{ID: id, URL: u.EscapedPath(), Mtime: mt})
			return nil
		})
		sort.Slice(list, func(i, j int) bool {
			return strings.ToLower(list[i].ID) < strings.ToLower(list[j].ID)
		})
		writeJSON(w, map[string]interface{}{"dir": cardsDir, "hasMeta": hasMeta, "cards": list})
	})

	mux.HandleFunc("/api/save", func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet:
			data, err := os.ReadFile(savePath)
			if err != nil {
				data = []byte("{}")
			}
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.Header().Set("Cache-Control", "no-store")
			w.Write(data)
		case http.MethodPost:
			if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
				http.Error(w, "harus application/json", http.StatusUnsupportedMediaType)
				return
			}
			body, err := io.ReadAll(io.LimitReader(r.Body, 8<<20))
			if err != nil || !json.Valid(body) {
				http.Error(w, "json tidak valid", http.StatusBadRequest)
				return
			}
			tmp := savePath + ".tmp"
			if err := os.WriteFile(tmp, body, 0o644); err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			if err := os.Rename(tmp, savePath); err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			writeJSON(w, map[string]bool{"ok": true})
		default:
			http.Error(w, "method tidak didukung", http.StatusMethodNotAllowed)
		}
	})

	mux.Handle("/config.json", noCache(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.ServeFile(w, r, configPath)
	})))

	cardsFS := http.StripPrefix("/cards/", http.FileServer(http.Dir(cardsDir)))
	mux.HandleFunc("/cards/", func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/") {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "max-age=3600")
		cardsFS.ServeHTTP(w, r)
	})

	mux.Handle("/", noCache(http.FileServer(http.Dir(webDir))))

	guard := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !hostOK(r) {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		mux.ServeHTTP(w, r)
	})

	var ln net.Listener
	var err error
	p := *port
	for i := 0; i < 20; i++ {
		ln, err = net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", p+i))
		if err == nil {
			p = p + i
			break
		}
	}
	if err != nil {
		fmt.Println("Tidak bisa membuka port:", err)
		fmt.Println("Tekan Enter untuk menutup.")
		fmt.Scanln()
		os.Exit(1)
	}

	addr := fmt.Sprintf("http://127.0.0.1:%d", p)
	fmt.Println("==========================================")
	fmt.Println("  Photo Pack - gacha simulator")
	fmt.Println("  Berjalan di:", addr)
	fmt.Println("  Folder kartu:", cardsDir)
	fmt.Println("  Tutup jendela ini untuk menghentikan app.")
	fmt.Println("==========================================")

	if !*noBrowser {
		go func() {
			time.Sleep(400 * time.Millisecond)
			openBrowser(addr)
		}()
	}

	srv := &http.Server{Handler: guard, ReadHeaderTimeout: 10 * time.Second}
	if err := srv.Serve(ln); err != nil {
		fmt.Println("Server berhenti:", err)
	}
}

func openBrowser(u string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", u)
	case "darwin":
		cmd = exec.Command("open", u)
	default:
		cmd = exec.Command("xdg-open", u)
	}
	cmd.Start()
}

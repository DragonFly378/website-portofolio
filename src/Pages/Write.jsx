import React, { useCallback, useEffect, useRef, useState } from "react";
import BlogLayout from "../Layout/BlogLayout";
import SEO from "../Components/SEO";
import MarkdownRenderer from "../Components/MarkdownRenderer";
import { api } from "../lib/api";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faBold,
  faItalic,
  faHeading,
  faLink,
  faImage,
  faQuoteLeft,
  faCode,
  faListUl,
  faListOl,
} from "@fortawesome/free-solid-svg-icons";

const TOOLBAR_ITEMS = [
  { type: "bold", icon: faBold, label: "Bold" },
  { type: "italic", icon: faItalic, label: "Italic" },
  { type: "h2", icon: faHeading, label: "Heading" },
  { type: "quote", icon: faQuoteLeft, label: "Quote" },
  { type: "code", icon: faCode, label: "Code" },
  { type: "link", icon: faLink, label: "Link" },
  { type: "image", icon: faImage, label: "Image" },
  { type: "ul", icon: faListUl, label: "Bullet list" },
  { type: "ol", icon: faListOl, label: "Numbered list" },
];

// Same quiet palette as /blog (blog-* tokens follow the light/dark toggle).
const INPUT_CLASS =
  "bg-transparent border border-blog-hairline rounded-lg px-4 py-2 text-blog-ink " +
  "placeholder:text-blog-muted focus:outline-none focus:border-blog-muted transition-colors duration-300";
const PRIMARY_BUTTON_CLASS =
  "bg-blog-accent hover:opacity-90 text-blog-bg px-5 py-2 rounded-full font-semibold text-sm " +
  "transition-opacity duration-300 disabled:opacity-50";
const SECONDARY_BUTTON_CLASS =
  "border border-blog-hairline hover:border-blog-muted text-blog-ink px-5 py-2 rounded-full text-sm " +
  "transition-colors duration-300 disabled:opacity-50";
const ERROR_CLASS = "text-blog-ink text-sm border-l-2 border-red pl-3";

const emptyForm = {
  id: null,
  title: "",
  excerpt: "",
  content: "",
  cover_url: "",
  tagsText: "",
  status: "draft",
};

const Write = React.memo(() => {
  const [authed, setAuthed] = useState(null); // null = checking, false, true
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");

  const [articles, setArticles] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [tab, setTab] = useState("write"); // write | preview
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const successTimeoutRef = useRef(null);
  const contentRef = useRef(null);

  const refreshArticles = useCallback(() => {
    api.listAdminArticles().then(setArticles).catch(() => {});
  }, []);

  useEffect(() => {
    api
      .me()
      .then(() => {
        setAuthed(true);
        refreshArticles();
      })
      .catch(() => setAuthed(false));
  }, [refreshArticles]);

  useEffect(() => () => clearTimeout(successTimeoutRef.current), []);

  const handleLogin = useCallback(
    async (e) => {
      e.preventDefault();
      setLoginError("");
      try {
        await api.login(password);
        setAuthed(true);
        setPassword("");
        refreshArticles();
      } catch (err) {
        setLoginError(err.message);
      }
    },
    [password, refreshArticles]
  );

  const handleLogout = useCallback(async () => {
    await api.logout().catch(() => {});
    setAuthed(false);
    setArticles([]);
    setForm(emptyForm);
  }, []);

  const loadArticle = useCallback(async (id) => {
    const data = await api.getAdminArticle(id);
    setForm({
      id: data.id,
      title: data.title,
      excerpt: data.excerpt,
      content: data.content,
      cover_url: data.cover_url || "",
      tagsText: (data.tags || []).join(", "),
      status: data.status,
    });
    setFormError("");
    setSuccessMessage("");
    setTab("write");
  }, []);

  const handleField = useCallback((field) => (e) => {
    setForm((prev) => ({ ...prev, [field]: e.target.value }));
  }, []);

  const handleSave = useCallback(
    async (status) => {
      setFormError("");
      setSuccessMessage("");

      if (!form.title || !form.excerpt || !form.content) {
        setFormError("Judul, excerpt, dan konten wajib diisi.");
        return;
      }

      setSaving(true);
      const payload = {
        title: form.title,
        excerpt: form.excerpt,
        content: form.content,
        cover_url: form.cover_url || null,
        tags: form.tagsText
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        status,
      };

      try {
        const saved = form.id
          ? await api.updateArticle(form.id, payload)
          : await api.createArticle(payload);

        setForm((prev) => ({ ...prev, id: saved.id, status: saved.status }));
        refreshArticles();

        setSuccessMessage(status === "published" ? "Published." : "Draft tersimpan.");
        clearTimeout(successTimeoutRef.current);
        successTimeoutRef.current = setTimeout(() => setSuccessMessage(""), 3000);
      } catch (err) {
        setFormError(err.message);
      } finally {
        setSaving(false);
      }
    },
    [form, refreshArticles]
  );

  const applyMarkdown = useCallback((type) => {
    const textarea = contentRef.current;
    if (!textarea) return;

    const { selectionStart, selectionEnd, value } = textarea;
    const selected = value.slice(selectionStart, selectionEnd);

    let insertText = selected;
    let selStart = selectionStart;
    let selEnd = selectionEnd;

    const place = (text, relStart, relLength) => {
      insertText = text;
      selStart = selectionStart + relStart;
      selEnd = selStart + relLength;
    };

    switch (type) {
      case "bold": {
        const label = selected || "teks tebal";
        place(`**${label}**`, 2, label.length);
        break;
      }
      case "italic": {
        const label = selected || "teks miring";
        place(`*${label}*`, 1, label.length);
        break;
      }
      case "h2": {
        const label = selected || "Judul";
        place(`## ${label}`, 3, label.length);
        break;
      }
      case "quote": {
        const label = selected || "Kutipan";
        place(`> ${label}`, 2, label.length);
        break;
      }
      case "code": {
        const label = selected || "kode";
        if (label.includes("\n")) {
          place(`\`\`\`\n${label}\n\`\`\``, 4, label.length);
        } else {
          place(`\`${label}\``, 1, label.length);
        }
        break;
      }
      case "link": {
        const label = selected || "teks link";
        place(`[${label}](url)`, label.length + 3, 3);
        break;
      }
      case "image": {
        const label = selected || "alt text";
        place(`![${label}](url)`, label.length + 4, 3);
        break;
      }
      case "ul": {
        const label = selected || "poin";
        place(`- ${label}`, 2, label.length);
        break;
      }
      case "ol": {
        const label = selected || "poin";
        place(`1. ${label}`, 3, label.length);
        break;
      }
      default:
        return;
    }

    const newValue = value.slice(0, selectionStart) + insertText + value.slice(selectionEnd);
    setForm((prev) => ({ ...prev, content: newValue }));

    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(selStart, selEnd);
    });
  }, []);

  const handleDelete = useCallback(async () => {
    if (!form.id) return;
    if (!window.confirm(`Hapus "${form.title}"? Tidak bisa dibatalkan.`)) return;

    await api.deleteArticle(form.id);
    setForm(emptyForm);
    refreshArticles();
  }, [form.id, form.title, refreshArticles]);

  if (authed === null) {
    return (
      <BlogLayout>
        <div className="flex items-center justify-center min-h-[70vh]">
          <div className="w-8 h-8 border-2 border-blog-accent border-t-transparent rounded-full animate-spin"></div>
        </div>
      </BlogLayout>
    );
  }

  if (!authed) {
    return (
      <BlogLayout>
        <SEO title="Write" path="/write" noindex />
        <div className="flex items-center justify-center min-h-[70vh] px-6">
          <form onSubmit={handleLogin} className="w-full max-w-xs flex flex-col gap-y-4">
            <h1 className="font-serif text-blog-ink text-3xl font-semibold text-center mb-2">
              Write
            </h1>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password"
              aria-label="Password"
              autoFocus
              className={INPUT_CLASS}
            />
            {loginError && <p className={ERROR_CLASS}>{loginError}</p>}
            <button type="submit" className={PRIMARY_BUTTON_CLASS}>
              Masuk
            </button>
          </form>
        </div>
      </BlogLayout>
    );
  }

  return (
    <BlogLayout>
      <SEO title="Write" path="/write" noindex />
      <section className="write-section w-11/12 xl:w-9/12 max-w-[1100px] mx-auto py-10 lg:py-14">
        <div className="grid grid-cols-1 lg:grid-cols-[220px_1fr] gap-10 lg:gap-14">
          {/* Sidebar: article list */}
          <aside className="flex flex-col">
            <button
              onClick={() => {
                setForm(emptyForm);
                setFormError("");
                setSuccessMessage("");
                setTab("write");
              }}
              className={`${SECONDARY_BUTTON_CLASS} w-full`}
            >
              + New Article
            </button>

            <p className="text-blog-muted text-xs uppercase tracking-wider mt-8 mb-2">
              Articles
            </p>
            <div className="flex flex-col divide-y divide-blog-hairline border-y border-blog-hairline">
              {articles.map((a) => (
                <button
                  key={a.id}
                  onClick={() => loadArticle(a.id)}
                  className="group text-left py-3 flex flex-col gap-y-0.5"
                >
                  <span
                    className={`text-sm truncate transition-colors duration-300 ${
                      form.id === a.id
                        ? "text-blog-accent"
                        : "text-blog-ink group-hover:text-blog-accent"
                    }`}
                  >
                    {a.title}
                  </span>
                  <span className="text-xs text-blog-muted">
                    {a.status === "published" ? "Published" : "Draft"}
                  </span>
                </button>
              ))}
              {articles.length === 0 && (
                <p className="text-blog-muted text-sm italic py-3">Belum ada artikel.</p>
              )}
            </div>

            <button
              onClick={handleLogout}
              className="text-blog-muted hover:text-blog-ink text-sm text-left mt-6 transition-colors duration-300"
            >
              Logout
            </button>
          </aside>

          {/* Editor */}
          <div className="flex flex-col min-w-0">
            <input
              value={form.title}
              onChange={handleField("title")}
              placeholder="Judul artikel"
              aria-label="Judul artikel"
              className="bg-transparent font-serif text-blog-ink text-3xl lg:text-4xl font-semibold
                         leading-snug placeholder:text-blog-muted focus:outline-none"
            />

            <textarea
              value={form.excerpt}
              onChange={handleField("excerpt")}
              placeholder="Excerpt — ringkasan 1-2 kalimat"
              aria-label="Excerpt"
              rows={2}
              className="bg-transparent text-blog-ink-soft text-base lg:text-lg leading-7 mt-3 resize-none
                         placeholder:text-blog-muted focus:outline-none"
            />

            <div className="flex flex-col sm:flex-row gap-4 mt-4">
              <input
                value={form.cover_url}
                onChange={handleField("cover_url")}
                placeholder="Cover image URL (opsional)"
                aria-label="Cover image URL"
                className={`${INPUT_CLASS} flex-1 text-sm`}
              />
              <input
                value={form.tagsText}
                onChange={handleField("tagsText")}
                placeholder="Tags, pisahkan dengan koma"
                aria-label="Tags"
                className={`${INPUT_CLASS} flex-1 text-sm`}
              />
            </div>

            <div className="h-px bg-blog-hairline my-8"></div>

            <div className="flex gap-6 text-sm mb-4">
              {["write", "preview"].map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={`capitalize pb-1 border-b-2 transition-colors duration-300 ${
                    tab === t
                      ? "text-blog-ink border-blog-accent"
                      : "text-blog-muted border-transparent hover:text-blog-ink"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            {tab === "write" ? (
              <div className="flex flex-col border border-blog-hairline rounded-lg focus-within:border-blog-muted transition-colors duration-300">
                <div className="flex flex-wrap gap-1 border-b border-blog-hairline px-2 py-1.5">
                  {TOOLBAR_ITEMS.map((item) => (
                    <button
                      key={item.type}
                      type="button"
                      title={item.label}
                      aria-label={item.label}
                      onClick={() => applyMarkdown(item.type)}
                      className="w-8 h-8 flex items-center justify-center rounded-md text-blog-muted
                                 hover:text-blog-ink hover:bg-blog-hairline transition-colors duration-300"
                    >
                      <FontAwesomeIcon icon={item.icon} className="text-sm" />
                    </button>
                  ))}
                </div>
                <textarea
                  ref={contentRef}
                  value={form.content}
                  onChange={handleField("content")}
                  placeholder="Tulis dengan Markdown..."
                  aria-label="Konten"
                  rows={20}
                  className="bg-transparent px-4 py-3 text-blog-ink font-mono text-sm leading-7 resize-y
                             placeholder:text-blog-muted focus:outline-none"
                />
              </div>
            ) : (
              <div className="min-h-[300px]">
                {form.content ? (
                  <MarkdownRenderer content={form.content} />
                ) : (
                  <p className="text-blog-muted italic">Belum ada konten buat di-preview.</p>
                )}
              </div>
            )}

            {formError && <p className={`${ERROR_CLASS} mt-4`}>{formError}</p>}
            {successMessage && (
              <p className="text-blog-accent text-sm font-semibold mt-4">{successMessage}</p>
            )}

            <div className="flex flex-wrap items-center gap-3 mt-6">
              <button
                disabled={saving}
                onClick={() => handleSave("draft")}
                className={SECONDARY_BUTTON_CLASS}
              >
                Save Draft
              </button>
              <button
                disabled={saving}
                onClick={() => handleSave("published")}
                className={PRIMARY_BUTTON_CLASS}
              >
                {form.status === "published" ? "Update Published" : "Publish"}
              </button>
              {form.id && (
                <button
                  onClick={handleDelete}
                  className="text-blog-muted hover:text-red text-sm ml-auto transition-colors duration-300"
                >
                  Delete
                </button>
              )}
            </div>
          </div>
        </div>
      </section>
    </BlogLayout>
  );
});

Write.displayName = "Write";

export default Write;

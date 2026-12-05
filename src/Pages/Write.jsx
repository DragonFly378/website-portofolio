import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  { type: "image", icon: faImage, label: "Upload gambar" },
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

// Backend (POST /api/uploads) accepts up to 10 MB; the editor keeps uploads to 5 MB.
const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

function imageFileError(file) {
  if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) {
    return `${file.name}: format tidak didukung (pakai JPG, PNG, atau WebP).`;
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return `${file.name}: file terlalu besar (maks 5 MB).`;
  }
  return null;
}

// "Foto [final].jpg" → "Foto final": file name without extension, safe inside ![...]
function altFromFileName(name) {
  return name.replace(/\.[^.]+$/, "").replace(/[[\]]/g, "").trim() || "gambar";
}

// Every ![alt](url) in the Markdown, with its position so the editor can jump to it.
// Placeholders written while an upload runs have a url starting with "uploading-".
const MARKDOWN_IMAGE = /!\[([^\]]*)\]\(([^)\s]+)\)/g;

function imagesInContent(content) {
  return Array.from(content.matchAll(MARKDOWN_IMAGE), (match) => ({
    alt: match[1],
    url: match[2],
    start: match.index,
    end: match.index + match[0].length,
    uploading: match[2].startsWith("uploading-"),
  }));
}

function imageFilesFrom(fileList) {
  return Array.from(fileList || []).filter((file) => file.type.startsWith("image/"));
}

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

  const [uploadingCount, setUploadingCount] = useState(0);
  const [coverUploading, setCoverUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const imageInputRef = useRef(null);
  const coverInputRef = useRef(null);
  const uploadSeqRef = useRef(0);
  // Bumped whenever a different article is opened, so an upload that finishes
  // late never writes into the wrong article.
  const editSessionRef = useRef(0);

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
    editSessionRef.current += 1;
    setAuthed(false);
    setArticles([]);
    setForm(emptyForm);
  }, []);

  const loadArticle = useCallback(async (id) => {
    const data = await api.getAdminArticle(id);
    editSessionRef.current += 1;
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

      if (uploadingCount > 0 || coverUploading) {
        setFormError("Tunggu upload gambar selesai dulu.");
        return;
      }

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
    [form, refreshArticles, uploadingCount, coverUploading]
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

  // Puts a placeholder per file at the cursor right away, then swaps each one
  // for ![alt](url) as its upload finishes (or removes it if the upload fails).
  const uploadContentImages = useCallback(
    async (files) => {
      const textarea = contentRef.current;
      if (!textarea || files.length === 0) return;

      setFormError("");
      const errors = [];
      const valid = files.filter((file) => {
        const error = imageFileError(file);
        if (error) errors.push(error);
        return !error;
      });
      if (errors.length) setFormError(errors.join(" "));
      if (valid.length === 0) return;

      const jobs = valid.map((file) => {
        uploadSeqRef.current += 1;
        return {
          file,
          alt: altFromFileName(file.name),
          placeholder: `![Uploading ${altFromFileName(file.name)}…](uploading-${uploadSeqRef.current})`,
        };
      });

      // Images are block-level: keep them on their own paragraph.
      const { selectionStart, selectionEnd, value } = textarea;
      const before = value.slice(0, selectionStart);
      const after = value.slice(selectionEnd);
      const lead = before && !before.endsWith("\n\n") ? (before.endsWith("\n") ? "\n" : "\n\n") : "";
      const trail = after && !after.startsWith("\n\n") ? (after.startsWith("\n") ? "\n" : "\n\n") : "";
      const block = jobs.map((job) => job.placeholder).join("\n\n");
      setForm((prev) => ({ ...prev, content: before + lead + block + trail + after }));

      const caret = before.length + lead.length + block.length;
      requestAnimationFrame(() => {
        textarea.focus();
        textarea.setSelectionRange(caret, caret);
      });

      const session = editSessionRef.current;
      const articleId = form.id;
      setUploadingCount((n) => n + jobs.length);

      await Promise.all(
        jobs.map(async (job) => {
          try {
            const { url } = await api.uploadImage(job.file, articleId);
            if (session !== editSessionRef.current) return;
            setForm((prev) => ({
              ...prev,
              // Function form: a "$" in the file name must not act as a replace pattern.
              content: prev.content.replace(job.placeholder, () => `![${job.alt}](${url})`),
            }));
          } catch (err) {
            if (session !== editSessionRef.current) return;
            setForm((prev) => ({ ...prev, content: prev.content.replace(job.placeholder, "") }));
            setFormError((prev) => [prev, `${job.file.name}: ${err.message}`].filter(Boolean).join(" "));
          } finally {
            setUploadingCount((n) => n - 1);
          }
        })
      );
    },
    [form.id]
  );

  const handleImagePicked = useCallback(
    (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = ""; // allow picking the same file again
      uploadContentImages(files);
    },
    [uploadContentImages]
  );

  const handleContentPaste = useCallback(
    (e) => {
      const files = imageFilesFrom(e.clipboardData?.files);
      if (files.length === 0) return; // plain text paste stays as is
      e.preventDefault();
      uploadContentImages(files);
    },
    [uploadContentImages]
  );

  const handleContentDragOver = useCallback((e) => {
    if (!Array.from(e.dataTransfer?.types || []).includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setDragActive(true);
  }, []);

  const handleContentDragLeave = useCallback(() => setDragActive(false), []);

  const handleContentDrop = useCallback(
    (e) => {
      setDragActive(false);
      const files = imageFilesFrom(e.dataTransfer?.files);
      if (files.length === 0) return;
      e.preventDefault();
      uploadContentImages(files);
    },
    [uploadContentImages]
  );

  const handleCoverPicked = useCallback(
    async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;

      setFormError("");
      const error = imageFileError(file);
      if (error) {
        setFormError(error);
        return;
      }

      const session = editSessionRef.current;
      setCoverUploading(true);
      try {
        const { url } = await api.uploadImage(file, form.id);
        if (session === editSessionRef.current) {
          setForm((prev) => ({ ...prev, cover_url: url }));
        }
      } catch (err) {
        if (session === editSessionRef.current) setFormError(`Cover: ${err.message}`);
      } finally {
        setCoverUploading(false);
      }
    },
    [form.id]
  );

  const contentImages = useMemo(() => imagesInContent(form.content), [form.content]);

  // Select an image's Markdown in the editor and bring it into view.
  const jumpToImage = useCallback((image) => {
    const textarea = contentRef.current;
    if (!textarea) return;
    textarea.focus();
    textarea.setSelectionRange(image.start, image.end);
    // Blur + focus makes browsers scroll the selection into view.
    textarea.blur();
    textarea.focus();
  }, []);

  const handleDelete = useCallback(async () => {
    if (!form.id) return;
    if (!window.confirm(`Hapus "${form.title}"? Tidak bisa dibatalkan.`)) return;

    await api.deleteArticle(form.id);
    editSessionRef.current += 1;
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
                editSessionRef.current += 1;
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
                  className="group text-left py-3 flex flex-col gap-y-0.5 rounded-sm
                             focus:outline-none focus-visible:ring-1 focus-visible:ring-blog-accent"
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
              <div className="flex-1 flex gap-2 min-w-0">
                <input
                  value={form.cover_url}
                  onChange={handleField("cover_url")}
                  placeholder="Cover image URL (opsional)"
                  aria-label="Cover image URL"
                  className={`${INPUT_CLASS} flex-1 min-w-0 text-sm`}
                />
                <button
                  type="button"
                  onClick={() => coverInputRef.current?.click()}
                  disabled={coverUploading}
                  className="border border-blog-hairline hover:border-blog-muted text-blog-ink px-4 rounded-lg
                             text-sm whitespace-nowrap transition-colors duration-300 disabled:opacity-50"
                >
                  {coverUploading ? "Uploading…" : "Upload"}
                </button>
                <input
                  ref={coverInputRef}
                  type="file"
                  accept={ACCEPTED_IMAGE_TYPES.join(",")}
                  onChange={handleCoverPicked}
                  className="hidden"
                />
              </div>
              <input
                value={form.tagsText}
                onChange={handleField("tagsText")}
                placeholder="Tags, pisahkan dengan koma"
                aria-label="Tags"
                className={`${INPUT_CLASS} flex-1 text-sm`}
              />
            </div>

            {form.cover_url && (
              <div className="flex items-center gap-3 mt-3">
                <img
                  src={form.cover_url}
                  alt="Cover preview"
                  loading="lazy"
                  className="w-24 h-16 object-cover rounded-md border border-blog-hairline"
                />
                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, cover_url: "" }))}
                  className="text-blog-muted hover:text-blog-ink text-sm transition-colors duration-300"
                >
                  Hapus cover
                </button>
              </div>
            )}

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
              <div
                className={`flex flex-col border rounded-lg transition-colors duration-300 ${
                  dragActive
                    ? "border-blog-accent border-dashed"
                    : "border-blog-hairline focus-within:border-blog-muted"
                }`}
              >
                <div className="flex flex-wrap items-center gap-1 border-b border-blog-hairline px-2 py-1.5">
                  {TOOLBAR_ITEMS.map((item) => (
                    <button
                      key={item.type}
                      type="button"
                      title={item.label}
                      aria-label={item.label}
                      onClick={() =>
                        item.type === "image"
                          ? imageInputRef.current?.click()
                          : applyMarkdown(item.type)
                      }
                      className="w-8 h-8 flex items-center justify-center rounded-md text-blog-muted
                                 hover:text-blog-ink hover:bg-blog-hairline transition-colors duration-300"
                    >
                      <FontAwesomeIcon icon={item.icon} className="text-sm" />
                    </button>
                  ))}
                  <input
                    ref={imageInputRef}
                    type="file"
                    accept={ACCEPTED_IMAGE_TYPES.join(",")}
                    multiple
                    onChange={handleImagePicked}
                    className="hidden"
                  />
                  <span className="ml-auto pr-2 text-xs text-blog-muted" aria-live="polite">
                    {uploadingCount > 0
                      ? `Mengupload ${uploadingCount} gambar…`
                      : "Drag & drop atau paste gambar"}
                  </span>
                </div>
                {contentImages.length > 0 && (
                  <div className="border-b border-blog-hairline px-4 py-3">
                    <p className="text-xs text-blog-muted mb-2">
                      Gambar di tulisan ini ({contentImages.length}) · klik buat loncat ke posisinya
                    </p>
                    <div className="flex gap-3 overflow-x-auto pb-1">
                      {contentImages.map((image) => (
                        <button
                          key={`${image.start}-${image.url}`}
                          type="button"
                          onClick={() => jumpToImage(image)}
                          title={image.alt || image.url}
                          className="group flex-shrink-0 w-28 text-left"
                        >
                          <div
                            className="w-28 h-20 rounded-md overflow-hidden border border-blog-hairline
                                       group-hover:border-blog-accent transition-colors duration-300
                                       flex items-center justify-center bg-blog-hairline"
                          >
                            {image.uploading ? (
                              <div className="w-5 h-5 border-2 border-blog-accent border-t-transparent rounded-full animate-spin"></div>
                            ) : (
                              <img
                                src={image.url}
                                alt={image.alt}
                                loading="lazy"
                                className="w-full h-full object-cover"
                              />
                            )}
                          </div>
                          <span className="block text-xs text-blog-muted group-hover:text-blog-ink truncate mt-1 transition-colors duration-300">
                            {image.uploading ? "Uploading…" : image.alt || "tanpa alt"}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <textarea
                  ref={contentRef}
                  value={form.content}
                  onChange={handleField("content")}
                  onPaste={handleContentPaste}
                  onDragOver={handleContentDragOver}
                  onDragLeave={handleContentDragLeave}
                  onDrop={handleContentDrop}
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
                disabled={saving || uploadingCount > 0 || coverUploading}
                onClick={() => handleSave("draft")}
                className={SECONDARY_BUTTON_CLASS}
              >
                Save Draft
              </button>
              <button
                disabled={saving || uploadingCount > 0 || coverUploading}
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

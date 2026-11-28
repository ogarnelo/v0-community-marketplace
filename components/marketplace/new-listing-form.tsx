"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { track } from "@vercel/analytics";
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Circle,
  ImagePlus,
  Loader2,
  Package,
  Save,
  School,
  Sparkles,
  Tag,
  X,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { uploadSanitizedPhoto, cleanupSanitizedPhotoUploads } from "@/lib/marketplace/upload-sanitized-photo";
import { dispatchPublishedListingAlerts } from "@/lib/marketplace/publish-alert-dispatch.mjs";
import { confirmOwnedListingInsert } from "@/lib/marketplace/confirm-owned-listing-insert.mjs";
import { BookIsbnLookup, type BookLookupBook } from "@/components/marketplace/book-isbn-lookup";
import { isValidIsbn, normalizeIsbn } from "@/lib/books/isbn";
import { bookFormats, bookLanguages, categories, conditions, gradeLevels } from "@/lib/mock-data";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  EMPTY_LISTING_DRAFT_PAYLOAD,
  type ListingDraftPayload,
  type ListingDraftPhoto,
} from "@/lib/marketplace/listing-draft";

const STORAGE_BUCKET = "listing-photos";
const MAX_FILES = 8;
const MAX_FILE_SIZE = 20 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

const UNIFORM_ITEMS = ["Polo o camiseta", "Pantalón", "Falda o pichi", "Chándal", "Sudadera o jersey", "Abrigo", "Calzado", "Ropa deportiva", "Lote completo", "Otros"];
const UNIFORM_SEASONS = ["Todo el año", "Verano", "Invierno", "Deporte", "No aplica"];
const SCHOOL_SUPPLIES = ["Papelería", "Material de dibujo", "Material de arte", "Geometría", "Archivadores y carpetas", "Calculadoras básicas", "Lote de material", "Otros"];
const TECH_ITEMS = ["Calculadora científica", "Calculadora gráfica", "Tablet", "Portátil", "E-reader", "Auriculares", "Accesorios", "Otros"];
const BAG_ITEMS = ["Mochila", "Estuche", "Bolsa de deporte", "Carrito", "Otros"];

const COURSE_REQUIRED_CATEGORIES = ["Libros de texto", "Lectura y literatura"];
const FALLBACK_GRADE_LEVEL = "Varios cursos";

type DemandListingPrefill = {
  title?: string;
  category?: string;
  gradeLevel?: string;
  isbn?: string;
  specificType?: string;
  sizeLabel?: string;
  brand?: string;
  model?: string;
};

type NewListingFormProps = {
  currentUserId: string;
  initialSchoolId: string;
  initialDirectorySchoolCode: string;
  initialSchoolName: string;
  initialSchoolCity: string;
  availableSchoolContexts: Array<{
    key: string; label: string; schoolId: string | null; directorySchoolCode: string | null
  }>;
  multischoolSelectorEnabled: boolean;
  initialPrefill?: DemandListingPrefill | null;
  activationOpportunityKey?: string | null;
  isSchoolAdmin?: boolean;
};

type PreviewFile = {
  file: File | null;
  previewUrl: string;
  storagePath?: string;
};

type ListingInsertPayload = {
  id: string;
  title: string;
  description: string;
  category: string;
  grade_level: string;
  condition: string;
  type: "sale" | "donation";
  listing_type: "sale" | "donation";
  isbn: string | null;
  book_edition_id: string | null;
  author: string | null;
  publisher: string | null;
  format: string | null;
  language: string | null;
  subject: string | null;
  specific_type: string | null;
  size_label: string | null;
  brand: string | null;
  model: string | null;
  season: string | null;
  price: number | null;
  original_price: number | null;
  seller_id: string;
  school_id: string | null;
  directory_school_code: string | null;
  status: "available";
  photos: string[];
};

type ListingPhotoInsertPayload = {
  listing_id: string;
  url: string;
  sort_order: number;
};

function sanitizeFileName(fileName: string) {
  return fileName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, "-")
    .replace(/[^a-zA-Z0-9._-]/g, "");
}

function normalizedCategory(category: string) {
  return category.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function isCourseRequired(category: string) {
  return COURSE_REQUIRED_CATEGORIES.some((item) => normalizedCategory(item) === normalizedCategory(category));
}

function isBookCategory(category: string) {
  const normalized = normalizedCategory(category);
  return normalized.includes("libro") || normalized.includes("lectura") || normalized.includes("literatura");
}

function isTextbookCategory(category: string) {
  return normalizedCategory(category).includes("libros de texto");
}

function isUniformCategory(category: string) {
  return normalizedCategory(category).includes("uniform");
}

function isSupplyCategory(category: string) {
  return normalizedCategory(category).includes("material escolar");
}

function isTechCategory(category: string) {
  const normalized = normalizedCategory(category);
  return normalized.includes("tecnologia") || normalized.includes("calculadora");
}

function isBagCategory(category: string) {
  return normalizedCategory(category).includes("mochila");
}

function parsePrice(value: string) {
  const normalized = value.trim().replace(",", ".");
  if (!normalized) return NaN;
  return Number(normalized);
}

function draftSignature(payload: ListingDraftPayload, photos: PreviewFile[] | ListingDraftPhoto[]) {
  return JSON.stringify({
    payload,
    photos: photos.map((photo: any) => {
      if (typeof photo?.path === "string") return photo.path;
      if (typeof photo?.storagePath === "string") return photo.storagePath;
      if (photo?.file) {
        return `${photo.file.name}:${photo.file.size}:${photo.file.lastModified}`;
      }
      return photo?.previewUrl || photo?.url || "";
    }),
  });
}

function SectionCard({
  icon,
  title,
  description,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5">
      <div className="mb-4 flex gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          {icon}
        </div>
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground sm:text-lg">{title}</h2>
          {description ? <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{description}</p> : null}
        </div>
      </div>
      {children}
    </section>
  );
}

export default function NewListingForm({
  currentUserId,
  initialSchoolId,
  initialDirectorySchoolCode,
  initialSchoolName,
  initialSchoolCity,
  availableSchoolContexts,
  multischoolSelectorEnabled,
  initialPrefill = null,
  activationOpportunityKey = null,
  isSchoolAdmin = false,
}: NewListingFormProps) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const suppressCategoryResetRef = useRef(false);
  const categoryEffectReadyRef = useRef(false);
  // A re-render can lag behind two rapid submits. These refs guard the current
  // operation synchronously and preserve the same ID across uncertain retries.
  const submissionInFlightRef = useRef(false);
  const pendingListingIdRef = useRef<string | null>(null);

  const initialContextKey = initialDirectorySchoolCode
    ? `directory:${initialDirectorySchoolCode}`
    : initialSchoolId ? `operational:${initialSchoolId}` : "no-school";
  const [selectedContextKey, setSelectedContextKey] = useState(() =>
    multischoolSelectorEnabled && initialContextKey !== "no-school" &&
      !availableSchoolContexts.some((school) => school.key === initialContextKey)
      ? "no-school" : initialContextKey
  );
  const selectedContext = multischoolSelectorEnabled
    ? availableSchoolContexts.find((school) => school.key === selectedContextKey) || null
    : null;
  // The server provides only active verified choices; arbitrary keys never
  // become a school_id or directory code in the listing payload.
  const effectiveSchoolId = multischoolSelectorEnabled
    ? selectedContext?.schoolId || null : initialSchoolId || null;
  const effectiveDirectoryCode = multischoolSelectorEnabled
    ? selectedContext?.directorySchoolCode || null : initialDirectorySchoolCode || null;

  const [loading, setLoading] = useState(false);
  const [isDonation, setIsDonation] = useState(false);
  const [title, setTitle] = useState(initialPrefill?.title || "");
  const [description, setDescription] = useState("");
  const [selectedCategory, setSelectedCategory] = useState(initialPrefill?.category || "");
  const [selectedGradeLevel, setSelectedGradeLevel] = useState(initialPrefill?.gradeLevel || "");
  const [selectedCondition, setSelectedCondition] = useState("");
  const [price, setPrice] = useState("");
  const [originalPrice, setOriginalPrice] = useState("");
  const [isbn, setIsbn] = useState(initialPrefill?.isbn || "");
  const [bookEditionId, setBookEditionId] = useState<string | null>(null);
  const [author, setAuthor] = useState("");
  const [publisher, setPublisher] = useState("");
  const [format, setFormat] = useState("");
  const [language, setLanguage] = useState("");
  const [subject, setSubject] = useState("");
  const [specificType, setSpecificType] = useState(initialPrefill?.specificType || "");
  const [sizeLabel, setSizeLabel] = useState(initialPrefill?.sizeLabel || "");
  const [brand, setBrand] = useState(initialPrefill?.brand || "");
  const [model, setModel] = useState(initialPrefill?.model || "");
  const [season, setSeason] = useState("");
  const [photos, setPhotos] = useState<PreviewFile[]>([]);
  const [photoError, setPhotoError] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiMessage, setAiMessage] = useState("");
  const aiInFlight = useRef(false);
  const aiRevision = useRef(0);
  const [submitError, setSubmitError] = useState("");
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const [draftLoading, setDraftLoading] = useState(true);
  const [draftSaving, setDraftSaving] = useState(false);
  const [draftExists, setDraftExists] = useState(false);
  const [draftMessage, setDraftMessage] = useState("");
  const [exitDialogOpen, setExitDialogOpen] = useState(false);
  const [restoreDialogOpen, setRestoreDialogOpen] = useState(false);
  const [pendingNavigationHref, setPendingNavigationHref] = useState<string | null>(null);
  const [pendingDraft, setPendingDraft] = useState<{
    payload: ListingDraftPayload;
    photos: ListingDraftPhoto[];
  } | null>(null);
  const [savedDraftSignature, setSavedDraftSignature] = useState(() =>
    draftSignature(EMPTY_LISTING_DRAFT_PAYLOAD, [])
  );

  const applyCatalogBook = (book: BookLookupBook) => {
    const nextAuthor = book.authors.join(", ");
    const conflicts = [
      Boolean(title.trim() && title.trim() !== book.title.trim()),
      Boolean(author.trim() && nextAuthor && author.trim() !== nextAuthor),
      Boolean(publisher.trim() && book.publisher && publisher.trim() !== book.publisher.trim()),
      Boolean(language && book.language && language !== book.language),
    ].some(Boolean);

    if (
      conflicts &&
      !window.confirm(
        "Ya hay datos bibliográficos distintos en el formulario. ¿Quieres sustituir título, autor, editorial e idioma por los asociados a este ISBN? No cambiaremos descripción, precio, estado, fotos, asignatura ni formato."
      )
    ) {
      return;
    }

    if (conflicts) {
      setTitle(book.title);
      if (nextAuthor) setAuthor(nextAuthor);
      if (book.publisher) setPublisher(book.publisher);
      if (book.language) setLanguage(book.language);
    } else {
      if (!title.trim()) setTitle(book.title);
      if (!author.trim() && nextAuthor) setAuthor(nextAuthor);
      if (!publisher.trim() && book.publisher) setPublisher(book.publisher);
      if (!language && book.language) setLanguage(book.language);
    }

    setBookEditionId(book.id);
  };

  const showBookFields = isBookCategory(selectedCategory);
  const showTextbookFields = isTextbookCategory(selectedCategory);
  const showUniformFields = isUniformCategory(selectedCategory);
  const showSupplyFields = isSupplyCategory(selectedCategory);
  const showTechFields = isTechCategory(selectedCategory);
  const showBagFields = isBagCategory(selectedCategory);
  const courseRequired = !isSchoolAdmin && isCourseRequired(selectedCategory);
  const selectedConditionOption = conditions.find((condition) => condition.value === selectedCondition) || null;
  const draftPayload = useMemo<ListingDraftPayload>(
    () => ({
      title,
      description,
      selectedCategory,
      selectedGradeLevel,
      selectedCondition,
      price,
      originalPrice,
      isbn,
      author,
      publisher,
      format,
      language,
      subject,
      specificType,
      sizeLabel,
      brand,
      model,
      season,
      isDonation,
      schoolContextKey: multischoolSelectorEnabled ? selectedContextKey : "",
    }),
    [
      title,
      description,
      selectedCategory,
      selectedGradeLevel,
      selectedCondition,
      price,
      originalPrice,
      isbn,
      author,
      publisher,
      format,
      language,
      subject,
      specificType,
      sizeLabel,
      brand,
      model,
      season,
      isDonation,
      multischoolSelectorEnabled,
      selectedContextKey,
    ]
  );
  const hasDraftContent =
    photos.length > 0 ||
    Object.entries(draftPayload).some(([key, value]) =>
      key === "schoolContextKey" ? false :
      key === "isDonation" ? value === true : typeof value === "string" && value.trim().length > 0
    );
  const currentDraftSignature = useMemo(
    () => draftSignature(draftPayload, photos),
    [draftPayload, photos]
  );
  const hasUnsavedChanges = currentDraftSignature !== savedDraftSignature;
  useEffect(() => { aiRevision.current += 1; }, [currentDraftSignature, loading, draftSaving, draftLoading, restoreDialogOpen]);
  const normalizedIsbnForQuality = isbn.replace(/[^0-9xX]/g, "");
  const listingQualityChecks = [
    { label: "Título descriptivo", done: title.trim().length >= 12 },
    { label: "Descripción útil", done: description.trim().length >= 40 },
    { label: "2 o más fotos reales", done: photos.length >= 2 },
    ...(courseRequired
      ? [{ label: "Curso o etapa", done: Boolean(selectedGradeLevel) }]
      : []),
    ...(showBookFields
      ? [
          {
            label: "ISBN exacto",
            done:
              normalizedIsbnForQuality.length === 10 ||
              normalizedIsbnForQuality.length === 13,
          },
          { label: "Editorial", done: publisher.trim().length >= 2 },
        ]
      : []),
  ];
  const listingQualityCompleted = listingQualityChecks.filter((item) => item.done).length;

  useEffect(() => {
    if (!categoryEffectReadyRef.current) {
      categoryEffectReadyRef.current = true;
      return;
    }

    if (suppressCategoryResetRef.current) {
      suppressCategoryResetRef.current = false;
      return;
    }

    setSpecificType("");
    setSizeLabel("");
    setBrand("");
    setModel("");
    setSeason("");

    if (!isBookCategory(selectedCategory)) {
      setIsbn("");
      setBookEditionId(null);
      setAuthor("");
      setPublisher("");
      setFormat("");
      setLanguage("");
      setSubject("");
    }
  }, [selectedCategory]);

  const schoolLabel = useMemo(() => {
    if (!initialSchoolId && !initialDirectorySchoolCode) return "Sin centro asignado";
    if (initialSchoolCity?.trim()) return `${initialSchoolName}, ${initialSchoolCity}`;
    return initialSchoolName;
  }, [initialSchoolCity, initialSchoolId, initialDirectorySchoolCode, initialSchoolName]);

  const normalizedGradeLevels = useMemo(() => Array.from(new Set(gradeLevels)).filter(Boolean), []);

  useEffect(() => {
    let cancelled = false;

    const loadDraft = async () => {
      try {
        const response = await fetch("/api/marketplace/listing-draft", { cache: "no-store" });
        if (!response.ok) return;
        const result = await response.json();
        const draft = result?.draft;
        if (!draft || cancelled) return;

        const payload = {
          ...EMPTY_LISTING_DRAFT_PAYLOAD,
          ...(draft.payload || {}),
        } as ListingDraftPayload;
        const draftPhotos = Array.isArray(draft.photos) ? (draft.photos as ListingDraftPhoto[]) : [];

        setPendingDraft({
          payload,
          photos: draftPhotos
            .filter((photo) => photo?.url && photo?.path)
            .slice(0, MAX_FILES),
        });
        setDraftExists(true);
        setRestoreDialogOpen(true);
      } catch (error) {
        console.error("draft_restore_failed");
      } finally {
        if (!cancelled) setDraftLoading(false);
      }
    };

    void loadDraft();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasUnsavedChanges) return;
      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsavedChanges]);

  useEffect(() => {
    if (!hasUnsavedChanges) return;

    const handleInternalNavigation = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }

      const target = event.target;
      if (!(target instanceof Element)) return;

      const anchor = target.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return;

      const nextUrl = new URL(anchor.href, window.location.href);
      if (nextUrl.origin !== window.location.origin) return;

      const currentUrl = new URL(window.location.href);
      if (
        nextUrl.pathname === currentUrl.pathname &&
        nextUrl.search === currentUrl.search &&
        nextUrl.hash === currentUrl.hash
      ) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      setPendingNavigationHref(`${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
      setExitDialogOpen(true);
    };

    document.addEventListener("click", handleInternalNavigation, true);
    return () => document.removeEventListener("click", handleInternalNavigation, true);
  }, [hasUnsavedChanges]);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;

    const updateKeyboardOffset = () => {
      const keyboardVisible = viewport.height < window.innerHeight * 0.8;
      const overlap = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      setKeyboardOffset(keyboardVisible ? overlap : 0);
    };

    updateKeyboardOffset();
    viewport.addEventListener("resize", updateKeyboardOffset);
    viewport.addEventListener("scroll", updateKeyboardOffset);

    return () => {
      viewport.removeEventListener("resize", updateKeyboardOffset);
      viewport.removeEventListener("scroll", updateKeyboardOffset);
    };
  }, []);

  const handlePickPhoto = () => fileInputRef.current?.click();

  const handleFilesSelected = (event: React.ChangeEvent<HTMLInputElement>) => {
    const incomingFiles = Array.from(event.target.files || []);
    setPhotoError("");
    setSubmitError("");
    if (incomingFiles.length === 0) return;

    const availableSlots = MAX_FILES - photos.length;
    if (availableSlots <= 0) {
      setPhotoError(`Solo puedes subir un máximo de ${MAX_FILES} fotos.`);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    const accepted: PreviewFile[] = [];
    for (const file of incomingFiles.slice(0, availableSlots)) {
      if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
        setPhotoError("Solo se permiten imágenes JPG, PNG o WEBP.");
        continue;
      }
      if (file.size > MAX_FILE_SIZE) {
        setPhotoError("La imagen original debe pesar menos de 20 MB.");
        continue;
      }
      accepted.push({ file, previewUrl: URL.createObjectURL(file), storagePath: undefined });
    }

    if (accepted.length > 0) setPhotos((prev) => [...prev, ...accepted]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleRemovePhoto = (index: number) => {
    setPhotos((prev) => {
      const target = prev[index];
      if (target?.file && target.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((_, i) => i !== index);
    });
  };

  const handleAiAssist = async () => {
    if (aiInFlight.current || loading || draftLoading || draftSaving || restoreDialogOpen) return;
    setAiError(""); setAiMessage("");
    const fresh = photos.filter(p => p.file instanceof File).slice(0,2);
    if (!fresh.length || fresh.some(p => !p.file || p.file.size > 2*1024*1024)) {
      setAiError("Selecciona una o dos fotos nuevas de hasta 2 MB."); return;
    }
    aiInFlight.current = true;
    const revision = aiRevision.current;
    setAiLoading(true);
    try {
      const body = new FormData();
      for (const p of fresh) if (p.file) body.append("photos",p.file);
      const response = await fetch("/api/marketplace/ai-assist",{method:"POST",body,cache:"no-store"});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo analizar el material.");
      if (revision !== aiRevision.current) {
        setAiError("El borrador ha cambiado durante el análisis. No se ha modificado ningún dato."); return;
      }
      const s = result.suggestion;
      if (!s || typeof s !== "object") throw new Error("No hay sugerencias.");
      if (!title.trim() && typeof s.title === "string") setTitle(s.title);
      if (!description.trim() && typeof s.description === "string") setDescription(s.description);
      if (!selectedCategory && categories.includes(s.category)) {
        suppressCategoryResetRef.current = true; setSelectedCategory(s.category);
      }
      if (!selectedGradeLevel && gradeLevels.includes(s.gradeLevel)) setSelectedGradeLevel(s.gradeLevel);
      const category = selectedCategory || s.category;
      if (category && (!s.category || category === s.category)) {
        if (isBookCategory(category)) {
          if (!isbn && typeof s.isbn === "string" && isValidIsbn(s.isbn)) setIsbn(s.isbn);
          if (!publisher && typeof s.publisher === "string") setPublisher(s.publisher);
        } else {
          if (!brand && typeof s.brand === "string") setBrand(s.brand);
          if (!model && typeof s.model === "string") setModel(s.model);
        }
      }
      setAiMessage("Revisa las sugerencias antes de publicar. El estado, precio y modalidad no se modifican.");
    } catch (error) {
      setAiError(error instanceof Error ? error.message : "No se pudo analizar el material.");
    } finally { aiInFlight.current=false; setAiLoading(false); }
  };

  const persistDraftPhotos = async (userId: string) => {
    const supabase = createClient();
    const nextPreviewFiles: PreviewFile[] = [];
    const draftPhotos: ListingDraftPhoto[] = [];

    for (let index = 0; index < photos.length; index += 1) {
      const photo = photos[index];

      if (photo.storagePath && !photo.file) {
        nextPreviewFiles.push(photo);
        draftPhotos.push({ url: photo.previewUrl, path: photo.storagePath });
        continue;
      }

      if (!photo.file) continue;

      const { path: filePath, publicUrl } = await uploadSanitizedPhoto(photo.file, "draft");
      if (!publicUrl) throw new Error("No se pudo guardar una foto del borrador.");

      nextPreviewFiles.push({ file: null, previewUrl: publicUrl, storagePath: filePath });
      draftPhotos.push({ url: publicUrl, path: filePath });
    }

    return { nextPreviewFiles, draftPhotos };
  };

  const saveDraft = async () => {
    if (draftSaving) return false;
    if (!hasDraftContent) {
      setDraftMessage("Añade algún dato antes de guardar el borrador.");
      return false;
    }

    setDraftSaving(true);
    setDraftMessage("");
    setSubmitError("");

    try {
      const supabase = createClient();
      const { nextPreviewFiles, draftPhotos } = await persistDraftPhotos(currentUserId);
      const response = await fetch("/api/marketplace/listing-draft", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payload: draftPayload, photos: draftPhotos }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result?.error || "No se pudo guardar el borrador.");

      setPhotos(nextPreviewFiles);
      setDraftExists(true);
      setSavedDraftSignature(draftSignature(draftPayload, draftPhotos));
      setDraftMessage("Borrador guardado. Podrás recuperarlo desde Mis anuncios.");
      return true;
    } catch {
      setSubmitError("No se pudo guardar el borrador.");
      return false;
    } finally {
      setDraftSaving(false);
    }
  };

  const restoreDraft = () => {
    if (!pendingDraft) {
      setRestoreDialogOpen(false);
      return;
    }

    const { payload, photos: draftPhotos } = pendingDraft;
    const savedSchoolKey = typeof payload.schoolContextKey === "string" ? payload.schoolContextKey : "";
    // A restored draft is not an authorization grant. Recheck its choice
    // against currently authorized active student contexts from the server.
    const safeSchoolKey = multischoolSelectorEnabled && savedSchoolKey
      ? savedSchoolKey === "no-school" || availableSchoolContexts.some((school) => school.key === savedSchoolKey)
        ? savedSchoolKey : "no-school"
      : selectedContextKey;
    if (multischoolSelectorEnabled) setSelectedContextKey(safeSchoolKey);
    suppressCategoryResetRef.current = Boolean(payload.selectedCategory);
    setTitle(payload.title);
    setDescription(payload.description);
    setSelectedCategory(payload.selectedCategory);
    setSelectedGradeLevel(payload.selectedGradeLevel);
    setSelectedCondition(payload.selectedCondition);
    setPrice(payload.price);
    setOriginalPrice(payload.originalPrice);
    setIsbn(payload.isbn);
    setAuthor(payload.author);
    setPublisher(payload.publisher);
    setFormat(payload.format);
    setLanguage(payload.language);
    setSubject(payload.subject);
    setSpecificType(payload.specificType);
    setSizeLabel(payload.sizeLabel);
    setBrand(payload.brand);
    setModel(payload.model);
    setSeason(payload.season);
    setIsDonation(Boolean(payload.isDonation));
    setPhotos(
      draftPhotos.map((photo) => ({
        file: null,
        previewUrl: photo.url,
        storagePath: photo.path,
      }))
    );
    setSavedDraftSignature(draftSignature({ ...payload,
      schoolContextKey: multischoolSelectorEnabled ? safeSchoolKey : ""
    }, draftPhotos));
    setDraftMessage(savedSchoolKey && safeSchoolKey === "no-school" && savedSchoolKey !== "no-school"
      ? "Borrador recuperado. Tu colegio anterior ya no está autorizado; selecciona otro o material general."
      : "Borrador recuperado. Puedes continuar donde lo dejaste.");
    setPendingDraft(null);
    setRestoreDialogOpen(false);
  };

  const discardStoredDraft = async () => {
    if (draftSaving) return;
    setDraftSaving(true);
    setSubmitError("");
    try {
      const response = await fetch("/api/marketplace/listing-draft", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preservePhotoPaths: [] }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result?.error || "No se pudo descartar el borrador.");

      setPendingDraft(null);
      setDraftExists(false);
      setRestoreDialogOpen(false);
      setDraftMessage("Borrador descartado. Puedes empezar un anuncio nuevo.");
    } catch {
      setSubmitError("No se pudo descartar el borrador.");
    } finally {
      setDraftSaving(false);
    }
  };

  const discardDraftAndLeave = async () => {
    setDraftSaving(true);
    setSubmitError("");
    try {
      const response = await fetch("/api/marketplace/listing-draft", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preservePhotoPaths: [] }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result?.error || "No se pudo descartar el borrador.");
      const destination = pendingNavigationHref || "/marketplace";
      setExitDialogOpen(false);
      setPendingNavigationHref(null);
      router.push(destination);
    } catch {
      setSubmitError("No se pudo descartar el borrador.");
    } finally {
      setDraftSaving(false);
    }
  };

  const handleLeaveRequest = (destination = "/marketplace") => {
    if (!hasUnsavedChanges) {
      router.push(destination);
      return;
    }
    setPendingNavigationHref(destination);
    setExitDialogOpen(true);
  };

  const saveDraftAndLeave = async () => {
    const saved = await saveDraft();
    if (!saved) return;
    const destination = pendingNavigationHref || "/marketplace";
    setExitDialogOpen(false);
    setPendingNavigationHref(null);
    router.push(destination);
  };

  const validateForm = () => {
    if (photos.length === 0) return "Debes añadir al menos una foto real del material.";
    if (!title.trim()) return "Debes indicar un título.";
    if (!description.trim()) return "Debes añadir una descripción.";
    if (!selectedCategory) return "Debes seleccionar una categoría.";
    if (courseRequired && !selectedGradeLevel) return "Debes seleccionar un curso o etapa para libros y lecturas.";
    if (!selectedCondition) return "Debes seleccionar el estado del material.";
    if (showBookFields && isbn.trim() && !isValidIsbn(isbn)) return "El ISBN no es válido. Revisa sus dígitos de control.";

    if (!isDonation) {
      if (!price.trim()) return "Debes indicar un precio para la venta.";
      const numericPrice = parsePrice(price);
      if (Number.isNaN(numericPrice) || numericPrice <= 0) return "El precio debe ser un número válido mayor que 0.";
      if (originalPrice.trim()) {
        const numericOriginalPrice = parsePrice(originalPrice);
        if (Number.isNaN(numericOriginalPrice) || numericOriginalPrice < 0) return "El precio original debe ser un número válido.";
      }
    }

    return null;
  };

  const uploadListingPhotos = async (listingId: string, userId: string, files: PreviewFile[]) => {
    const supabase = createClient();
    const uploadedPhotoRows: ListingPhotoInsertPayload[] = [];
    // Only paths newly created for this unpublished listing may be rolled back.
    // Reused draft photos are intentionally excluded from cleanup.
    const newlyUploadedPaths: string[] = [];

    try {
      for (let index = 0; index < files.length; index += 1) {
        const photo = files[index];

        if (photo.storagePath && !photo.file) {
          uploadedPhotoRows.push({ listing_id: listingId, url: photo.previewUrl, sort_order: index });
          continue;
        }

        if (!photo.file) continue;

        // The listing is not committed yet. Stage a sanitized photo in the
        // owner's draft folder; never upload raw pixels to Storage.
        const { path: filePath, publicUrl } = await uploadSanitizedPhoto(photo.file, "draft");
        newlyUploadedPaths.push(filePath);
        if (!publicUrl) throw new Error("No se pudo obtener la URL pública de una imagen.");
        uploadedPhotoRows.push({ listing_id: listingId, url: publicUrl, sort_order: index });
      }
      return uploadedPhotoRows;
    } catch {
      // The listing INSERT has not started yet. An unsuccessful multi-photo
      // upload must not leave newly uploaded Storage objects orphaned.
      if (newlyUploadedPaths.length > 0) {
        try {
          await cleanupSanitizedPhotoUploads(newlyUploadedPaths);
        } catch {
          console.error("new_listing_upload_cleanup_failed");
        }
      }
      throw new Error("listing_photo_upload_failed");
    }
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submissionInFlightRef.current) return;
    submissionInFlightRef.current = true;
    setLoading(true);
    setSubmitError("");
    setPhotoError("");
    // A successful listing INSERT is a committed operation even if later
    // photo metadata fails; never prompt the seller to submit a duplicate.
    let committedListingId: string | null = null;

    try {
      const validationError = validateForm();
      if (validationError) {
        setSubmitError(validationError);
        return;
      }

      const supabase = createClient();

      // Server-selected student context is authoritative: never pull a stale
      // profiles.school_id after a family chooses a national directory centre.
      if (isSchoolAdmin && (effectiveSchoolId !== (initialSchoolId || null) ||
          effectiveDirectoryCode !== (initialDirectorySchoolCode || null))) {
        throw new Error("LISTING_SCHOOL_ADMIN_CONTEXT_CHANGED");
      }
      if (multischoolSelectorEnabled && selectedContextKey !== "no-school" &&
          !availableSchoolContexts.some((school) => school.key === selectedContextKey)) {
        throw new Error("LISTING_SCHOOL_CONTEXT_NOT_AUTHORIZED");
      }
      const directorySchoolCode = effectiveDirectoryCode;
      const listingId = pendingListingIdRef.current || crypto.randomUUID();
      pendingListingIdRef.current = listingId;
      const uploadedPhotoRows = await uploadListingPhotos(listingId, currentUserId, photos);
      const photoUrls = uploadedPhotoRows.map((photo) => photo.url);
      if (photoUrls.length === 0) throw new Error("Debes añadir al menos una foto real del material.");

      const payload: ListingInsertPayload = {
        id: listingId,
        title: title.trim(),
        description: description.trim(),
        category: selectedCategory,
        grade_level: selectedGradeLevel || FALLBACK_GRADE_LEVEL,
        condition: selectedCondition,
        type: isDonation ? "donation" : "sale",
        listing_type: isDonation ? "donation" : "sale",
        isbn: showBookFields && isbn.trim() ? normalizeIsbn(isbn)?.canonicalIsbn || null : null,
        book_edition_id: showBookFields ? bookEditionId : null,
        author: showBookFields && author.trim() ? author.trim() : null,
        publisher: showBookFields && publisher.trim() ? publisher.trim() : null,
        format: showBookFields && format ? format : null,
        language: showBookFields && language ? language : null,
        subject: showTextbookFields && subject.trim() ? subject.trim() : null,
        specific_type:
          (showUniformFields || showSupplyFields || showTechFields || showBagFields) && specificType.trim()
            ? specificType.trim()
            : null,
        size_label: showUniformFields && sizeLabel.trim() ? sizeLabel.trim() : null,
        brand: (showTechFields || showBagFields) && brand.trim() ? brand.trim() : null,
        model: showTechFields && model.trim() ? model.trim() : null,
        season: showUniformFields && season.trim() ? season.trim() : null,
        price: isDonation ? null : parsePrice(price),
        original_price: isDonation || !originalPrice.trim() ? null : parsePrice(originalPrice),
        seller_id: currentUserId,
        school_id: effectiveSchoolId,
        directory_school_code: directorySchoolCode,
        status: "available",
        photos: photoUrls,
      };

      const insertion = await confirmOwnedListingInsert({
        listingId,
        sellerId: currentUserId,
        insert: async () => {
          const { error } = await supabase.from("listings").insert(payload);
          return { error };
        },
        // The same seller's session and RLS govern reconciliation, never admin.
        lookupOwned: async () => supabase.from("listings")
          .select("id,seller_id")
          .eq("id", listingId)
          .eq("seller_id", currentUserId)
          .maybeSingle(),
      });
      committedListingId = listingId;
      if (insertion === "recovered") {
        console.error("listing_insert_recovered_after_ambiguous_response");
        router.push(`/marketplace/edit/${listingId}?photosPending=1`);
        router.refresh();
        return;
      }
      const { error: listingPhotosError } = await supabase.from("listing_photos").insert(uploadedPhotoRows);
      if (listingPhotosError) throw listingPhotosError;

      track("listing_created", {
        listing_type: isDonation ? "donation" : "sale",
        source: activationOpportunityKey ? "demand_opportunity" : "direct",
      });

      void fetch("/api/marketplace/listing-draft", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          preservePhotoPaths: photos
            .map((photo) => photo.storagePath)
            .filter((path): path is string => Boolean(path)),
        }),
      }).catch(() => {
        console.error("published_draft_cleanup_failed");
      });

      // This is an independent, idempotent follow-up to a committed listing.
      // Do not make the seller wait for every recipient to be matched/emailed.
      // keepalive permits the small POST to continue across navigation.
      void dispatchPublishedListingAlerts(() => fetch(
        "/api/marketplace/listings/match-saved-searches", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          keepalive: true,
          body: JSON.stringify({ listingId, opportunityKey: activationOpportunityKey }),
        }
      )).then((result) => {
        if (!result.ok) {
          // Include the HTTP failure type; never log private recipient details.
          console.error("Avisos guardados pendientes de revisión", result.reason);
        }
      }).catch(() => {
        console.error("saved_search_alert_dispatch_failed");
      });

      void fetch("/api/analytics/acquisition", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventType: "listing_published",
          entityId: listingId,
        }),
        keepalive: true,
      }).catch(() => undefined);

      router.push(`/marketplace/listing/${listingId}?published=1`);
      router.refresh();
    } catch {
      // If the listing INSERT committed, a generic "retry publication" message
      // would create a second listing. Navigate to the existing listing editor.
      if (committedListingId) {
        console.error("listing_published_photo_metadata_incomplete");
        router.push(`/marketplace/edit/${committedListingId}?photosPending=1`);
        router.refresh();
        return;
      }
      // Never reflect a database / storage provider diagnostic into the browser.
      console.error("listing_publish_failed");
      setSubmitError("No se pudo publicar el anuncio. Comprueba los datos e inténtalo de nuevo.");
    } finally {
      submissionInFlightRef.current = false;
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-muted/20">
      <div className="mx-auto max-w-3xl px-3 pb-28 pt-4 sm:px-6 sm:pb-10 sm:pt-6 lg:px-8">
        <button
          type="button"
          onClick={handleLeaveRequest}
          className="mb-4 inline-flex min-h-10 items-center gap-1.5 rounded-full px-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" /> Volver al marketplace
        </button>

        <div className="mb-5 sm:mb-7">
          <p className="text-sm font-medium text-primary">Nuevo anuncio</p>
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-4xl">Sube tu anuncio</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            Completa lo imprescindible y Wetudy adaptará los detalles según la categoría.
          </p>
        </div>

        {activationOpportunityKey ? (
          <div className="mb-5 rounded-2xl border border-primary/20 bg-primary/5 px-4 py-3 text-sm">
            Hay familias esperando este tipo de material. Hemos precompletado únicamente los datos conocidos; puedes cambiar cualquier campo antes de publicar.
          </div>
        ) : null}

        {draftLoading ? (
          <div className="mb-5 rounded-2xl border bg-background px-4 py-3 text-sm text-muted-foreground">
            Buscando borradores guardados...
          </div>
        ) : draftMessage ? (
          <div className="mb-5 rounded-2xl border border-primary/20 bg-primary/5 px-4 py-3 text-sm text-foreground">
            {draftMessage}
          </div>
        ) : null}

        <form onSubmit={handleSubmit} onChangeCapture={() => { aiRevision.current += 1; }} className="flex flex-col gap-5">
          <input ref={fileInputRef} type="file" accept=".jpg,.jpeg,.png,.webp" multiple className="hidden" onChange={handleFilesSelected} />

          <SectionCard icon={<ImagePlus className="h-5 w-5" />} title="Fotos" description="Sube hasta 8 fotos. La primera será la principal y es obligatoria.">
            <button type="button" onClick={handlePickPhoto} className="flex min-h-36 w-full flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-background p-5 text-center transition hover:bg-muted/40 sm:min-h-44">
              <ImagePlus className="mb-2 h-9 w-9 text-muted-foreground" />
              <span className="text-sm font-semibold text-foreground">Añadir fotos del material</span>
              <span className="mt-1 text-xs leading-relaxed text-muted-foreground">JPG, PNG o WEBP. Hasta 20 MB de origen; optimización automática segura.</span>
            </button>
            <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-3">
              {Array.from({ length: MAX_FILES }).map((_, index) => {
                const photo = photos[index];
                return photo ? (
                  <div key={photo.previewUrl} className="relative aspect-square overflow-hidden rounded-2xl border bg-muted">
                    <img src={photo.previewUrl} alt={`Foto ${index + 1}`} className="h-full w-full object-cover" />
                    {index === 0 ? <span className="absolute bottom-1 left-1 rounded-full bg-background/95 px-2 py-0.5 text-[10px] font-medium text-foreground shadow-sm">Principal</span> : null}
                    <button type="button" onClick={() => handleRemovePhoto(index)} className="absolute right-1.5 top-1.5 rounded-full bg-background/95 p-1 shadow" aria-label="Quitar foto"><X className="h-4 w-4" /></button>
                  </div>
                ) : (
                  <button key={`empty-${index}`} type="button" onClick={handlePickPhoto} className="flex aspect-square items-center justify-center rounded-2xl border border-dashed border-border bg-muted/20 text-muted-foreground transition hover:bg-muted/40" aria-label={`Añadir foto ${index + 1}`}>
                    <ImagePlus className="h-5 w-5" />
                  </button>
                );
              })}
            </div>
            {photoError && <p className="mt-3 text-sm text-destructive">{photoError}</p>}
            {process.env.NEXT_PUBLIC_AI_PUBLISH_PILOT === "true" && (
              <div className="mt-4 rounded-2xl border p-4 space-y-2">
                <p className="font-semibold">Wetudy Easy</p>
                <p className="text-sm text-muted-foreground">Analiza hasta dos fotos nuevas. No incluyas caras, nombres ni otros datos personales. Al pulsar se envían al proveedor de IA; revisa las sugerencias antes de publicar.</p>
                <Button type="button" variant="outline" onClick={handleAiAssist} disabled={aiLoading || loading || draftSaving || draftLoading || restoreDialogOpen || !photos.some(p=>p.file)}>
                  {aiLoading ? "Analizando..." : "Completar con IA"}
                </Button>
                {aiError && <p role="alert" className="text-sm text-destructive">{aiError}</p>}
                {aiMessage && <p role="status" className="text-sm">{aiMessage}</p>}
              </div>
            )}
          </SectionCard>

          <SectionCard icon={<Package className="h-5 w-5" />} title="Información básica" description="Explica qué es y el estado real del material.">
            <div className="grid gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor="title">Título *</Label>
                <Input id="title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ej: Libro Matemáticas 3.º ESO" className="h-11" />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="description">Descripción *</Label>
                <Textarea id="description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Describe el estado, editorial, edición, marcas de uso..." rows={5} />
                <div className="flex items-start justify-between gap-3 text-xs text-muted-foreground">
                  <p className="max-w-xl">“Descripción útil” se completa al llegar a 40 caracteres. Cuenta el estado real, marcas de uso y cualquier detalle que ayude a decidir.</p>
                  <span className={description.trim().length >= 40 ? "shrink-0 font-medium text-emerald-600" : "shrink-0"}>
                    {Math.min(description.trim().length, 40)} / 40
                  </span>
                </div>
              </div>
            </div>
          </SectionCard>

          <SectionCard icon={<BookOpen className="h-5 w-5" />} title="Categoría y detalles" description="Los campos cambian según lo que selecciones.">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2 sm:col-span-2">
                <Label>Categoría *</Label>
                <Select value={selectedCategory} onValueChange={setSelectedCategory}>
                  <SelectTrigger className="h-11"><SelectValue placeholder="Seleccionar categoría" /></SelectTrigger>
                  <SelectContent>{categories.map((category) => <SelectItem key={category} value={category}>{category}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-2">
                <Label>Curso / Etapa {courseRequired ? "*" : "(opcional)"}</Label>
                <Select value={selectedGradeLevel} onValueChange={setSelectedGradeLevel}>
                  <SelectTrigger className="h-11"><SelectValue placeholder={courseRequired ? "Seleccionar curso" : "Varios cursos"} /></SelectTrigger>
                  <SelectContent>{normalizedGradeLevels.map((gradeLevel) => <SelectItem key={gradeLevel} value={gradeLevel}>{gradeLevel}</SelectItem>)}</SelectContent>
                </Select>
                {!courseRequired ? <p className="text-xs leading-relaxed text-muted-foreground">Para mochilas, tecnología, uniformes y otros materiales puede servir a varios cursos.</p> : null}
              </div>
              <div className="flex flex-col gap-2">
                <Label>Estado *</Label>
                <Select value={selectedCondition} onValueChange={setSelectedCondition}>
                  <SelectTrigger className="h-11 w-full min-w-0">
                    <span className="min-w-0 flex-1 truncate text-left">
                      {selectedConditionOption?.label || "Seleccionar estado"}
                    </span>
                  </SelectTrigger>
                  <SelectContent className="w-[min(360px,calc(100vw-2rem))]">
                    {conditions.map((condition) => (
                      <SelectItem key={condition.value} value={condition.value} textValue={condition.label}>
                        <div className="flex flex-col gap-0.5 py-0.5"><span className="font-medium">{condition.label}</span><span className="whitespace-normal text-xs leading-relaxed text-muted-foreground">{condition.description}</span></div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {selectedConditionOption ? (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {selectedConditionOption.description}
                  </p>
                ) : null}
              </div>
            </div>

            {selectedCategory ? (
              <div className="mt-5 rounded-2xl bg-muted/40 p-4">
                <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-foreground"><Sparkles className="h-4 w-4 text-primary" />Detalles recomendados para {selectedCategory}</div>

                {showBookFields ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="flex flex-col gap-2 sm:col-span-2"><Label htmlFor="isbn">ISBN</Label><Input id="isbn" value={isbn} onChange={(e) => { setIsbn(e.target.value); setBookEditionId(null); }} placeholder="Opcional, 10 o 13 dígitos" className="h-11" inputMode="numeric" /></div>
                    <BookIsbnLookup isbn={isbn} onApply={applyCatalogBook} />
                    {showTextbookFields ? <div className="flex flex-col gap-2"><Label htmlFor="subject">Asignatura</Label><Input id="subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Ej: Lengua, Matemáticas" className="h-11" /></div> : null}
                    <div className="flex flex-col gap-2"><Label htmlFor="author">Autor</Label><Input id="author" value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Opcional" className="h-11" /></div>
                    <div className="flex flex-col gap-2"><Label htmlFor="publisher">Editorial</Label><Input id="publisher" value={publisher} onChange={(e) => setPublisher(e.target.value)} placeholder="Ej: Santillana, SM, Oxford" className="h-11" /></div>
                    <div className="flex flex-col gap-2"><Label>Formato</Label><Select value={format} onValueChange={setFormat}><SelectTrigger className="h-11"><SelectValue placeholder="Opcional" /></SelectTrigger><SelectContent>{bookFormats.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select></div>
                    <div className="flex flex-col gap-2"><Label>Idioma</Label><Select value={language} onValueChange={setLanguage}><SelectTrigger className="h-11"><SelectValue placeholder="Opcional" /></SelectTrigger><SelectContent>{bookLanguages.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select></div>
                  </div>
                ) : null}

                {showUniformFields ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="flex flex-col gap-2"><Label>Prenda</Label><Select value={specificType} onValueChange={setSpecificType}><SelectTrigger className="h-11"><SelectValue placeholder="Seleccionar" /></SelectTrigger><SelectContent>{UNIFORM_ITEMS.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select></div>
                    <div className="flex flex-col gap-2"><Label htmlFor="size-label">Talla</Label><Input id="size-label" value={sizeLabel} onChange={(e) => setSizeLabel(e.target.value)} placeholder="Ej: 8, 10, M" className="h-11" /></div>
                    <div className="flex flex-col gap-2 sm:col-span-2"><Label>Temporada</Label><Select value={season} onValueChange={setSeason}><SelectTrigger className="h-11"><SelectValue placeholder="Opcional" /></SelectTrigger><SelectContent>{UNIFORM_SEASONS.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select></div>
                  </div>
                ) : null}

                {showSupplyFields ? <div className="flex flex-col gap-2"><Label>Tipo de material</Label><Select value={specificType} onValueChange={setSpecificType}><SelectTrigger className="h-11"><SelectValue placeholder="Seleccionar" /></SelectTrigger><SelectContent>{SCHOOL_SUPPLIES.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select></div> : null}

                {showTechFields ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="flex flex-col gap-2"><Label>Tipo</Label><Select value={specificType} onValueChange={setSpecificType}><SelectTrigger className="h-11"><SelectValue placeholder="Seleccionar" /></SelectTrigger><SelectContent>{TECH_ITEMS.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select></div>
                    <div className="flex flex-col gap-2"><Label htmlFor="brand">Marca</Label><Input id="brand" value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Ej: Casio, Apple" className="h-11" /></div>
                    <div className="flex flex-col gap-2 sm:col-span-2"><Label htmlFor="model">Modelo</Label><Input id="model" value={model} onChange={(e) => setModel(e.target.value)} placeholder="Ej: FX-991SP X II" className="h-11" /></div>
                  </div>
                ) : null}

                {showBagFields ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="flex flex-col gap-2"><Label>Tipo</Label><Select value={specificType} onValueChange={setSpecificType}><SelectTrigger className="h-11"><SelectValue placeholder="Seleccionar" /></SelectTrigger><SelectContent>{BAG_ITEMS.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select></div>
                    <div className="flex flex-col gap-2"><Label htmlFor="bag-brand">Marca</Label><Input id="bag-brand" value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Opcional" className="h-11" /></div>
                  </div>
                ) : null}

                {!showBookFields && !showUniformFields && !showSupplyFields && !showTechFields && !showBagFields ? <p className="text-sm leading-relaxed text-muted-foreground">Usa la descripción para añadir los datos importantes. Evitamos pedir campos innecesarios para publicar más rápido.</p> : null}
              </div>
            ) : null}
          </SectionCard>

          <SectionCard
            icon={<Sparkles className="h-5 w-5" />}
            title="Calidad del anuncio"
            description="Cuanta más información útil incluyas, más fácil será que otra familia encuentre y entienda tu anuncio."
          >
            <div className="flex items-center justify-between gap-3 rounded-xl border bg-muted/20 p-3">
              <div>
                <p className="text-sm font-medium text-foreground">
                  {listingQualityCompleted} de {listingQualityChecks.length} recomendaciones completadas
                </p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  Son recomendaciones para mejorar búsquedas y claridad; no bloquean la publicación.
                </p>
              </div>
              <span className="text-lg font-bold text-primary">
                {Math.round((listingQualityCompleted / Math.max(1, listingQualityChecks.length)) * 100)}%
              </span>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {listingQualityChecks.map((item) => (
                <div key={item.label} className="flex items-center gap-2 rounded-xl border px-3 py-2 text-sm">
                  {item.done ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                  ) : (
                    <Circle className="h-4 w-4 shrink-0 text-muted-foreground" />
                  )}
                  <span className={item.done ? "text-foreground" : "text-muted-foreground"}>
                    {item.label}
                  </span>
                </div>
              ))}
            </div>
          </SectionCard>

          <SectionCard icon={<Tag className="h-5 w-5" />} title="Precio o donación" description="Elige si quieres vender el material o donarlo. El pago se acuerda directamente por chat.">
            <div className="grid grid-cols-2 gap-2 rounded-2xl bg-muted/40 p-1.5">
              <button type="button" onClick={() => setIsDonation(false)} className={`min-h-11 rounded-xl px-3 text-sm font-semibold transition ${!isDonation ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`}>Venta</button>
              <button type="button" onClick={() => setIsDonation(true)} className={`min-h-11 rounded-xl px-3 text-sm font-semibold transition ${isDonation ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`}>Donación</button>
            </div>

            {!isDonation ? (
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-2"><Label htmlFor="price">Precio de venta *</Label><div className="relative"><Input id="price" type="text" inputMode="decimal" enterKeyHint="done" value={price} onChange={(e) => setPrice(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }} placeholder="Ej: 12" className="h-11 pr-9" /><span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">€</span></div></div>
                <div className="flex flex-col gap-2"><Label htmlFor="original-price">Precio original</Label><div className="relative"><Input id="original-price" type="text" inputMode="decimal" enterKeyHint="done" value={originalPrice} onChange={(e) => setOriginalPrice(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }} placeholder="Opcional" className="h-11 pr-9" /><span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">€</span></div></div>
              </div>
            ) : (
              <div className="mt-4 rounded-2xl border border-primary/20 bg-primary/5 p-4 text-sm leading-relaxed text-muted-foreground">Este anuncio aparecerá como donación. Wetudy facilita el contacto y conserva el historial del acuerdo.</div>
            )}
          </SectionCard>

          <div className="rounded-2xl border bg-background p-4 text-sm leading-relaxed text-muted-foreground">
            <div className="mb-1 flex items-center gap-2 font-medium text-foreground"><School className="h-4 w-4 text-primary" />Centro asociado</div>
            {multischoolSelectorEnabled && !isSchoolAdmin ? (
              <div className="mt-2 space-y-2">
                <Label htmlFor="listing-school-context">Colegio de este anuncio</Label>
                <Select value={selectedContextKey} onValueChange={setSelectedContextKey}>
                  <SelectTrigger id="listing-school-context" className="min-h-11">
                    <SelectValue placeholder="Selecciona un colegio" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="no-school">Material general (sin colegio)</SelectItem>
                    {availableSchoolContexts.map((school) => (
                      <SelectItem key={school.key} value={school.key}>{school.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs">Puedes elegir cualquiera de tus centros vigentes.
                  No es necesario seleccionar un estudiante.</p>
              </div>
            ) : <p>{schoolLabel}</p>}
            {isSchoolAdmin ? (
              <p className="mt-2 text-xs">
                Como AMPA o centro, el anuncio queda vinculado a este centro. Puedes indicar un curso concreto o dejar “Varios cursos”; podrás comprar y contactar con usuarios de cualquier centro.
              </p>
            ) : null}
          </div>

          {submitError && <div className="rounded-2xl bg-destructive/10 p-3 text-sm text-destructive">{submitError}</div>}

          <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 p-3 backdrop-blur sm:static sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none" style={keyboardOffset > 0 ? { bottom: `${keyboardOffset}px` } : undefined}>
            <div className="mx-auto grid max-w-3xl grid-cols-2 gap-2 sm:flex sm:gap-3">
              <Button
                type="button"
                variant="outline"
                disabled={draftSaving || loading || !hasDraftContent}
                className="min-h-12 gap-2"
                onClick={() => void saveDraft()}
              >
                {draftSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                Guardar borrador
              </Button>
              <Button type="submit" disabled={loading || draftSaving} className="min-h-12 text-base sm:px-8">
                {loading ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Publicando...</> : "Publicar anuncio"}
              </Button>
              <Button type="button" variant="ghost" className="hidden min-h-12 sm:inline-flex" onClick={handleLeaveRequest}>
                Salir
              </Button>
            </div>
          </div>
        </form>

        <AlertDialog open={exitDialogOpen} onOpenChange={setExitDialogOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>¿Qué hacemos con este anuncio?</AlertDialogTitle>
              <AlertDialogDescription>
                Puedes guardarlo como borrador para continuar más tarde o descartar los datos y las fotos que todavía no has publicado.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="gap-2 sm:flex-row">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setExitDialogOpen(false);
                  setPendingNavigationHref(null);
                }}
                disabled={draftSaving}
              >
                Cancelar
              </Button>
              <Button type="button" variant="outline" onClick={() => void saveDraftAndLeave()} disabled={draftSaving}>
                {draftSaving ? "Guardando..." : "Guardar borrador y salir"}
              </Button>
              <Button type="button" variant="destructive" onClick={() => void discardDraftAndLeave()} disabled={draftSaving}>
                Descartar y salir
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog open={restoreDialogOpen} onOpenChange={() => undefined}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Tienes un borrador guardado</AlertDialogTitle>
              <AlertDialogDescription>
                ¿Quieres recuperar el anuncio donde lo dejaste o descartar ese borrador y empezar de nuevo?
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="gap-2 sm:flex-row">
              <Button
                type="button"
                variant="destructive"
                onClick={() => void discardStoredDraft()}
                disabled={draftSaving}
              >
                {draftSaving ? "Descartando..." : "Descartar borrador"}
              </Button>
              <Button type="button" onClick={restoreDraft} disabled={draftSaving}>
                Recuperar borrador
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}

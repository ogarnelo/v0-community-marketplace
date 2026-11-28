import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { suggestListingFromPhotos } from "@/lib/marketplace/ai-listing-suggestion";

export const runtime = "nodejs";
export const maxDuration = 30;
const MAX_FILE = 2 * 1024 * 1024;
const MAX_BODY = 4 * 1024 * 1024 + 16384;
const headers = {"Cache-Control":"private, no-store"};
function fail(error: string,status:number){return NextResponse.json({error},{status,headers});}

export async function POST(request: Request) {
  // Preview only until independent production activation work is approved.
  const apiKey=process.env.OPENAI_API_KEY, model=process.env.OPENAI_LISTING_MODEL;
  if(process.env.VERCEL_ENV !== "preview" || process.env.AI_PUBLISH_ENABLED !== "true" || !apiKey || !model)
    return fail("La publicación asistida no está disponible.",503);
  try {
    const supabase=await createClient();
    const {data:{user},error}=await supabase.auth.getUser();
    if(error || !user) return fail("Debes iniciar sesión.",401);
    if(!(process.env.AI_PUBLISH_ALLOWED_USER_IDS||"").split(",").map(s=>s.trim()).includes(user.id))
      return fail("Cuenta no incluida en la prueba.",403);
    const length=Number(request.headers.get("content-length"));
    if(!Number.isSafeInteger(length)||length<=0||length>MAX_BODY) return fail("Tamaño de petición no admitido.",413);
    const body=await request.formData().catch(()=>null);
    const photos=body?.getAll("photos")||[];
    if(photos.length<1||photos.length>2||!photos.every(p=>p instanceof File && p.size>0 && p.size<=MAX_FILE && ["image/jpeg","image/png","image/webp"].includes(p.type)))
      return fail("Selecciona una o dos fotografías válidas de hasta 2 MB.",400);
    const {data:allowed,error:quotaError}=await createAdminClient().rpc("claim_listing_ai_slot_v1",{p_user_id:user.id});
    if(quotaError) return fail("No se pudo comprobar la cuota.",503);
    if(allowed!==true) return fail("Has alcanzado el límite de análisis.",429);
    const buffers=await Promise.all((photos as File[]).map(async p=>Buffer.from(await p.arrayBuffer())));
    const suggestion=await suggestListingFromPhotos(buffers,{apiKey,model});
    return NextResponse.json({suggestion},{headers});
  } catch { return fail("No se pudo analizar el material. Puedes completar el anuncio manualmente.",502); }
}

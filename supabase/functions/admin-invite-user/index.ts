// REHOBOTH BUSINESS CONTROL — secure user invitation endpoint
// Deploy as: supabase/functions/admin-invite-user/index.ts
// Required function secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authHeader = req.headers.get("Authorization");
  if (!supabaseUrl || !serviceKey || !authHeader) {
    return json({ error: "Configuration serveur ou authentification manquante." }, 500);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const token = authHeader.replace(/^Bearer\s+/i, "");
  const { data: authData, error: authError } = await admin.auth.getUser(token);
  if (authError || !authData.user) return json({ error: "Session invalide." }, 401);
  const callerId = authData.user.id;

  let input: {
    email?: string;
    role?: string;
    site_ids?: string[];
    business_units?: Array<{ id: string; role: string }>;
    redirect_to?: string;
  };
  try { input = await req.json(); } catch { return json({ error: "Corps JSON invalide." }, 400); }

  const email = String(input.email || "").trim().toLowerCase();
  const role = String(input.role || "seller").trim();
  const orgRoles = ["admin", "site_manager", "seller"];
  const unitRoles = ["unit_manager", "accountant", "admin", "seller", "viewer"];
  const siteIds = Array.isArray(input.site_ids) ? [...new Set(input.site_ids.map(String))] : [];
  const units = Array.isArray(input.business_units) ? input.business_units : [];

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "Adresse e-mail invalide." }, 400);
  if (!orgRoles.includes(role)) return json({ error: "Rôle organisation invalide. Le rôle PDG ne peut pas être attribué par invitation." }, 400);
  if (siteIds.some(id => !/^[0-9a-f-]{36}$/i.test(id))) return json({ error: "Identifiant de site invalide." }, 400);
  if (units.some(u => !u || !/^[0-9a-f-]{36}$/i.test(String(u.id)) || !unitRoles.includes(String(u.role)))) {
    return json({ error: "Affectation de filiale ou rôle de filiale invalide." }, 400);
  }

  const { data: callerMemberships, error: callerError } = await admin
    .from("organization_members")
    .select("organization_id, role, organizations(name)")
    .eq("user_id", callerId);
  if (callerError) return json({ error: callerError.message }, 500);
  const membership = (callerMemberships || []).find(m => m.organizations?.name === "REHOBOTH GROUP" && ["pdg", "admin"].includes(String(m.role).toLowerCase()));
  if (!membership) return json({ error: "Seuls le PDG ou un administrateur autorisé peuvent inviter des utilisateurs." }, 403);
  if (role === "admin" && String(membership.role).toLowerCase() !== "pdg") {
    return json({ error: "Seul le PDG peut nommer un administrateur." }, 403);
  }
  const organizationId = membership.organization_id;

  if (siteIds.length) {
    const { data, error } = await admin.from("sites").select("id").eq("organization_id", organizationId).in("id", siteIds);
    if (error) return json({ error: error.message }, 500);
    if ((data || []).length !== siteIds.length) return json({ error: "Un ou plusieurs sites ne correspondent pas à cette organisation." }, 400);
  }
  if (units.length) {
    const unitIds = [...new Set(units.map(u => String(u.id)))];
    const { data, error } = await admin.from("business_units").select("id").eq("organization_id", organizationId).in("id", unitIds);
    if (error) return json({ error: error.message }, 500);
    if ((data || []).length !== unitIds.length) return json({ error: "Une ou plusieurs filiales ne correspondent pas à cette organisation." }, 400);
  }

  const redirectTo = input.redirect_to ? String(input.redirect_to) : undefined;
  const { data: inviteData, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
    ...(redirectTo ? { redirectTo } : {}),
    data: { organization_name: "REHOBOTH GROUP" },
  });
  if (inviteError || !inviteData.user) return json({ error: inviteError?.message || "Invitation impossible." }, 400);
  const userId = inviteData.user.id;

  const { error: memberError } = await admin.from("organization_members").upsert({
    organization_id: organizationId, user_id: userId, role,
  }, { onConflict: "organization_id,user_id" });
  if (memberError) return json({ error: "Invitation créée, mais adhésion non enregistrée : " + memberError.message, invited_user_id: userId }, 500);

  if (siteIds.length) {
    const { error } = await admin.from("site_members").upsert(
      siteIds.map(site_id => ({ site_id, user_id: userId })),
      { onConflict: "site_id,user_id" },
    );
    if (error) return json({ error: "Adhésion créée, mais affectation des sites échouée : " + error.message, invited_user_id: userId }, 500);
  }

  if (units.length) {
    const rows = units.map(u => ({
      organization_id: organizationId, business_unit_id: String(u.id), user_id: userId, role: String(u.role),
    }));
    const { error } = await admin.from("business_unit_members").upsert(rows, { onConflict: "business_unit_id,user_id" });
    if (error) return json({ error: "Adhésion créée, mais affectation des filiales échouée : " + error.message, invited_user_id: userId }, 500);
  }

  return json({ success: true, invited_user_id: userId, email, role, sites_assigned: siteIds.length, units_assigned: units.length });
});

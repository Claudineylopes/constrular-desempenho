import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const DOMINIO = "@constrular.local";
const limpaUsuario = (u: string) => String(u || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9._-]/g, "");
const lePapel = (p: string) => (p === "admin" || p === "geral") ? p : "gerente";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const { data: quem, error: eu } = await admin.auth.getUser(token);
    if (eu || !quem?.user) return resp({ erro: "Sessão inválida. Entre de novo." }, 401);
    const { data: perfil, error: ep } = await admin.from("perfis").select("papel, loja").eq("user_id", quem.user.id).maybeSingle();
    const ehAdmin = perfil?.papel === "admin", ehGerente = perfil?.papel === "gerente" && !!perfil?.loja;
    const b = await req.json();
    console.log("usuarios", JSON.stringify({ acao: b.acao, uid: quem.user.id, papel: perfil?.papel ?? null, ep: ep?.message ?? null }));

    // ----- acesso dos vendedores (admin ou gerente da loja do vendedor) -----
    if (["listarVend", "criarVend", "senhaVend", "removerVend"].includes(b.acao)) {
      if (!ehAdmin && !ehGerente) return resp({ erro: "Só o administrador ou o gerente da loja podem mexer no acesso dos vendedores." }, 403);
      const podeLoja = (lj: string | null) => ehAdmin || (!!lj && lj === perfil!.loja);
      if (b.acao === "listarVend") {
        let q = admin.from("perfis").select("user_id, nome, usuario, loja, vendedor_id").eq("papel", "vendedor");
        if (!ehAdmin) q = q.eq("loja", perfil!.loja);
        const { data, error } = await q;
        if (error) return resp({ erro: error.message }, 400);
        return resp({ usuarios: data || [] });
      }
      if (b.acao === "criarVend") {
        const usuario = limpaUsuario(b.usuario);
        if (!usuario || !b.vendedor_id || !b.senha || String(b.senha).length < 6) return resp({ erro: "Preencha o usuário e uma senha de pelo menos 6 caracteres." }, 400);
        const { data: v } = await admin.from("vendedores").select("id, loja, data").eq("id", b.vendedor_id).maybeSingle();
        if (!v) return resp({ erro: "Vendedor não encontrado." }, 404);
        if (!podeLoja(v.loja)) return resp({ erro: "Você só pode criar acesso para vendedores da sua loja." }, 403);
        const { data: ja } = await admin.from("perfis").select("usuario").eq("vendedor_id", v.id).maybeSingle();
        if (ja) return resp({ erro: "Esse vendedor já tem acesso (usuário " + ja.usuario + ")." }, 400);
        const { data: novo, error } = await admin.auth.admin.createUser({ email: usuario + DOMINIO, password: b.senha, email_confirm: true });
        if (error) return resp({ erro: error.message.includes("already") ? "Esse usuário já existe. Escolha outro." : error.message }, 400);
        const nome = (v.data && (v.data as Record<string, string>).nome) || usuario;
        const { error: e2 } = await admin.from("perfis").insert({ user_id: novo.user.id, nome, usuario, papel: "vendedor", loja: v.loja, vendedor_id: v.id });
        if (e2) { await admin.auth.admin.deleteUser(novo.user.id); return resp({ erro: e2.message }, 400); }
        return resp({ ok: true, usuario, user_id: novo.user.id });
      }
      const { data: alvo } = await admin.from("perfis").select("papel, loja").eq("user_id", b.user_id).maybeSingle();
      if (!alvo || alvo.papel !== "vendedor") return resp({ erro: "Usuário de vendedor não encontrado." }, 404);
      if (!podeLoja(alvo.loja)) return resp({ erro: "Esse vendedor não é da sua loja." }, 403);
      if (b.acao === "senhaVend") {
        if (!b.senha || String(b.senha).length < 6) return resp({ erro: "A senha precisa ter pelo menos 6 caracteres." }, 400);
        const { error } = await admin.auth.admin.updateUserById(b.user_id, { password: b.senha });
        if (error) return resp({ erro: error.message }, 400);
        return resp({ ok: true });
      }
      const { error } = await admin.auth.admin.deleteUser(b.user_id);
      if (error) return resp({ erro: error.message }, 400);
      return resp({ ok: true });
    }

    // ----- usuários do sistema (só admin) -----
    if (!ehAdmin) return resp({ erro: "Só o administrador pode gerenciar usuários." }, 403);
    if (b.acao === "criar") {
      const usuario = limpaUsuario(b.usuario);
      if (!usuario || !b.nome || !b.senha || String(b.senha).length < 6) return resp({ erro: "Preencha nome, usuário e uma senha de pelo menos 6 caracteres." }, 400);
      const papel = lePapel(b.papel);
      if (papel === "gerente" && !b.loja) return resp({ erro: "Escolha a filial do gerente." }, 400);
      const { data: novo, error } = await admin.auth.admin.createUser({ email: usuario + DOMINIO, password: b.senha, email_confirm: true });
      if (error) return resp({ erro: error.message.includes("already") ? "Esse usuário já existe." : error.message }, 400);
      const { error: e2 } = await admin.from("perfis").insert({ user_id: novo.user.id, nome: b.nome, usuario, papel, loja: papel === "gerente" ? b.loja : null });
      if (e2) { await admin.auth.admin.deleteUser(novo.user.id); return resp({ erro: e2.message }, 400); }
      return resp({ ok: true, usuario });
    }
    if (b.acao === "senha") {
      if (!b.user_id || !b.senha || String(b.senha).length < 6) return resp({ erro: "A senha precisa ter pelo menos 6 caracteres." }, 400);
      const { error } = await admin.auth.admin.updateUserById(b.user_id, { password: b.senha });
      if (error) return resp({ erro: error.message }, 400);
      return resp({ ok: true });
    }
    if (b.acao === "alterar") {
      const { data: alvo } = await admin.from("perfis").select("papel").eq("user_id", b.user_id).maybeSingle();
      if (alvo?.papel === "vendedor") return resp({ erro: "O acesso de vendedor é mudado na aba Equipe." }, 400);
      const papel = lePapel(b.papel);
      if (papel === "gerente" && !b.loja) return resp({ erro: "Escolha a filial do gerente." }, 400);
      const { error } = await admin.from("perfis").update({ nome: b.nome, papel, loja: papel === "gerente" ? b.loja : null }).eq("user_id", b.user_id);
      if (error) return resp({ erro: error.message }, 400);
      return resp({ ok: true });
    }
    if (b.acao === "remover") {
      if (b.user_id === quem.user.id) return resp({ erro: "Você não pode remover o seu próprio usuário." }, 400);
      const { error } = await admin.auth.admin.deleteUser(b.user_id);
      if (error) return resp({ erro: error.message }, 400);
      return resp({ ok: true });
    }
    return resp({ erro: "Ação desconhecida." }, 400);
  } catch (e) {
    return resp({ erro: String((e as Error)?.message || e) }, 500);
  }
});

-- Notificações no celular (22/12/2026). Aplicado como migração push_notificacoes.
-- push_subs: inscrições Web Push de cada usuário (só o próprio lê/grava).
-- app_segredos: chave VAPID (lida só pela edge function com service_role). O valor NÃO fica no repositório.
grant select, update on public.conversas to service_role; -- migração service_role_conversas_update (leitura do vendedor)

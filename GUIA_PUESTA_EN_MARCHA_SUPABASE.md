# Guía Rápida: Puesta en Marcha de GastroCost PRO V23.0 en la Nube (UE)

Esta guía conecta tu aplicación **GastroCost PRO** con tu base de datos privada en Europa (**Supabase Frankfurt**) en 4 pasos de menos de 5 minutos y con **coste inicial 0 €**.

---

## Paso 1 — Crear tu proyecto en Supabase (Región Unión Europea)
1. Entra en [supabase.com](https://supabase.com), crea una cuenta gratuita y pulsa **New Project**.
2. En **Region**, selecciona obligatoriamente **Central EU (Frankfurt)** (`eu-central-1`) para cumplimiento estricto RGPD en la UE.
3. Anota la contraseña de base de datos y espera ~1 minuto a que arranque.

---

## Paso 2 — Crear tablas y seguridad RLS con 1 clic
1. En el menú izquierdo de Supabase abre **SQL Editor → New Query**.
2. Abre el archivo [001_gastrocost_saas.sql](supabase/migrations/001_gastrocost_saas.sql), copia **todo su contenido**, pégalo en el editor SQL y pulsa **Run**.
3. En **Authentication → Providers → Email**, asegúrate de tener **Email** activado y, para dar altas directas sin esperar confirmación de correo del hostelero, desactiva **Confirm email** (o envía el enlace de acceso directamente desde Supabase).

---

## Paso 3 — Crear tu usuario Superadmin
1. En **Authentication → Users → Add user → Create new user**, crea tu usuario con tu email y contraseña (marca **Auto Confirm User**).
2. Vuelve al **SQL Editor** y ejecuta esta línea poniendo tu email real para darte rol `superadmin`:

```sql
update public.tenants
set role = 'superadmin',
    plan = 'pro',
    status = 'active',
    paid_until = current_date + 3650,
    restaurant_name = 'GastroCost Central Admin'
where email = 'TU_EMAIL@AQUI.COM';
```

---

## Paso 4 — Conectar la App y activar el Escáner Pro (opcional)
1. En Supabase ve a **Project Settings → API** y copia:
   - **Project URL** (`https://xxxxx.supabase.co`)
   - **anon public** key (`eyJ...`)
2. Abre tu GastroCost PRO → **⚙️ Ajustes → 👑 Panel Superadmin / Conectar Supabase → Configuración & Legal**, pega tu `Project URL` y `Anon Key`, rellena tu **WhatsApp, Email y datos fiscales LSSI-CE** y pulsa **Guardar Configuración**.
3. Inicia sesión con tu usuario `superadmin`. Desde ese momento:
   - Quien abra la URL verá la pantalla de **Login cerrado** con tus botones de contacto por WhatsApp/Email.
   - Tus clientes entran con su usuario, pasan por el **Onboarding limpio de 30 s** con firma del **Contrato DPA (Art. 28 RGPD)** y sincronizan recetas/APPCC entre PC, iPad y móvil.
4. *(Solo si vendes el **Plan Pro** con foto de albaranes)*: en **Netlify → Site configuration → Environment variables**, añade estas 3 variables privadas y redespliega:
   - `SUPABASE_URL` = tu Project URL
   - `SUPABASE_ANON_KEY` = tu anon key
   - `GEMINI_API_KEY` = tu clave de Google AI Studio (nunca visible en el navegador del cliente).

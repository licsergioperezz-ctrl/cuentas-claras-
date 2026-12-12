# Cuentas Claras

Historial de abonos de una deuda. Un abono **solo se descuenta cuando lo autorizan las dos personas**.

## Puesta en marcha (una sola vez, unos 15 minutos, mejor desde una computadora)

1. Entra a https://supabase.com, crea una cuenta y un proyecto (plan gratuito).
2. En el proyecto abre **SQL Editor**, pega todo el contenido de `supabase/esquema.sql` y pulsa **Run**.
3. Copia la **URL del proyecto** y la clave **publishable** (o **anon**) desde los ajustes de API
   (o el botón **Connect**). Pégalas en `docs/config.js`:

       window.CONFIG = {
         SUPABASE_URL: "https://xxxx.supabase.co",
         SUPABASE_KEY: "sb_publishable_..."
       };

   Nunca uses la clave `service_role` / `secret`.
4. En **Authentication**, ajustes del proveedor **Email**, desactiva **Confirm email**.
   Así se puede entrar al momento de crear la cuenta.
5. Publica en GitHub Pages:
   1. En https://github.com/new crea un repositorio, por ejemplo `cuentas-claras`.
      Con el plan gratuito de GitHub, Pages requiere que sea **Public**.
   2. En el repositorio: **Add file > Upload files**, arrastra las carpetas `docs` y `supabase`
      y este archivo, y pulsa **Commit changes**.
   3. **Settings > Pages**. En *Source* elige **Deploy from a branch**, rama **main**, carpeta **/docs**, y **Save**.
   4. En unos minutos la app estará en `https://TU-USUARIO.github.io/cuentas-claras/`

   El repositorio puede ser público porque la clave publishable/anon está hecha para verse; los datos los
   protegen las reglas de `esquema.sql`. Nunca subas la clave `service_role` / `secret`.

## Instalar en el celular
- **Android (Chrome):** abre la dirección, menú ⋮ > *Instalar app* / *Agregar a la pantalla principal*.
- **iPhone (Safari):** abre la dirección, botón Compartir > *Agregar a inicio*.

## Uso
1. Una persona crea su cuenta, pulsa **Nueva deuda** y comparte el enlace.
2. La otra abre el enlace, crea su cuenta y pulsa **Aceptar deuda**.
3. Cualquiera registra un abono. Queda *pendiente* (su autorización ya cuenta).
4. La otra persona pulsa **Autorizar** (se descuenta) o **Rechazar** (no se descuenta).

En iPhone, si la app instalada pide entrar de nuevo, usa el mismo correo. Si el enlace se abre en Safari
y no en la app, también puedes escribir el código en **Tengo un código**.

## Lo que conviene saber
- Los cambios aparecen en el otro celular en unos 5 segundos con la app abierta. No hay notificaciones.
- Montos en pesos mexicanos.
- Un abono autorizado no se puede editar ni borrar.
- No incluye recuperación de contraseña.
- Supabase pausa los proyectos gratuitos sin actividad por un tiempo; se reactivan desde su panel.
- Es un registro entre dos personas, no sustituye un pagaré ni un contrato.

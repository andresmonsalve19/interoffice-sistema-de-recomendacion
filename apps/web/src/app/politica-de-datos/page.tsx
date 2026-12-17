import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'Política de tratamiento de datos · Asesor Interoffice',
};

/** Fecha desde la que rige esta versión; cambiar la política exige cambiarla (B94 punto 20). */
const VIGENTE_DESDE = '17 de diciembre de 2026';

/**
 * Política de tratamiento de datos personales de Interoffice (Ley 1581 de 2012; Decreto 1377 de
 * 2013, hoy Decreto 1074 de 2015, art. 2.2.2.25.3.1). La enlaza la autorización de datos
 * (`TEXTO_HABEAS_DATA`). Redactada con los datos que dio el usuario el 2026-12-17 y con lo que
 * hace el sistema; conviene que la revise un abogado (context/12 B5).
 */
export default function PoliticaDeDatos() {
  return (
    // tabIndex -1: el enlace «Saltar al contenido» deja el foco aquí.
    <main
      id="contenido"
      tabIndex={-1}
      className="flex w-full flex-1 flex-col items-center bg-sol px-5 py-6 focus:outline-none sm:px-8 sm:py-10"
    >
      <article className="flex w-full max-w-[760px] flex-col gap-6 text-base text-pretty text-tinta">
        <Image
          src="/marca/logo-interoffice.webp"
          alt="Interoffice"
          width={386}
          height={112}
          priority
          unoptimized
          className="h-[46px] w-auto self-start"
        />
        <header className="flex flex-col gap-2">
          <h1 className="text-[1.75rem] leading-tight font-bold text-balance text-indigo sm:text-4xl">
            Política de tratamiento de datos personales
          </h1>
          <p className="text-suave">
            Comercializadora Interoffice S.A.S. · Vigente desde el {VIGENTE_DESDE}.
          </p>
        </header>

        <Seccion titulo="1. Quién es el responsable">
          <p>
            Comercializadora Interoffice S.A.S. («Interoffice»), NIT 901.735.027-1, con domicilio en
            la Calle 77 #73-20 de Barranquilla, Colombia. Correo: comercial@interoffice.com.co.
            Teléfonos: 313 529 34 49 y 314 594 89 23.
          </p>
        </Seccion>

        <Seccion titulo="2. A qué datos aplica">
          <p>A los datos de las personas y empresas que usan el asesor virtual de Interoffice:</p>
          <Lista>
            <li>tipo y número de documento, nombre o razón social y correo electrónico;</li>
            <li>la contraseña, guardada de forma que nadie la puede leer;</li>
            <li>
              lo que escriben al asesor, las calificaciones y comentarios sobre sus respuestas y lo
              que buscan sin encontrar;
            </li>
            <li>
              los productos que agregan o quitan de su cotización, las cotizaciones que piden y si
              piden hablar con un asesor;
            </li>
            <li>una huella cifrada de la conexión, que sirve para limitar los intentos.</li>
          </Lista>
          <p>No se piden datos sensibles.</p>
        </Seccion>

        <Seccion titulo="3. Para qué se usan">
          <Lista>
            <li>Identificar al cliente y mostrarle los precios de la lista que le corresponde.</li>
            <li>
              Atender sus consultas con el asesor virtual y enviarle por correo las cotizaciones que
              pida.
            </li>
            <li>Enviarle avisos de su cuenta, como la creación o el cambio de su contraseña.</li>
            <li>
              Analizar de forma estadística cómo se usa el asesor, para mejorar la atención y el
              catálogo.
            </li>
            <li>Revisar la calidad de las respuestas del asesor virtual.</li>
            <li>
              Solo si el cliente lo acepta aparte: que el área comercial lo contacte por correo
              electrónico, o por WhatsApp al número que le haya dado, sobre sus cotizaciones, los
              productos que dejó en su cotización o su solicitud de hablar con un asesor, viendo con
              su nombre lo que hizo en el asesor. Este permiso es opcional y se puede retirar en
              cualquier momento escribiendo a comercial@interoffice.com.co.
            </li>
          </Lista>
        </Seccion>

        <Seccion titulo="4. Cómo se protegen">
          <Lista>
            <li>La conexión con el sitio va cifrada.</li>
            <li>Las contraseñas se guardan transformadas, de forma que no se pueden leer.</li>
            <li>
              Solo entra al panel de administración el personal autorizado, con contraseña y un
              segundo código.
            </li>
            <li>
              Las lecturas de las conversaciones y de las listas de clientes desde el panel quedan
              registradas.
            </li>
          </Lista>
        </Seccion>

        <Seccion titulo="5. Proveedores y transferencia internacional">
          <p>
            Interoffice se apoya en proveedores que tratan los datos solo bajo sus instrucciones.
            Todos están fuera de Colombia:
          </p>
          <Lista>
            <li>Hostinger (Estados Unidos), donde funciona el servidor del sistema.</li>
            <li>Backblaze (Estados Unidos), que guarda las copias de seguridad cifradas.</li>
            <li>Cloudflare (Estados Unidos), que protege el sitio.</li>
            <li>Brevo (Francia), que envía los correos.</li>
            <li>
              OpenAI, Anthropic y Google (Estados Unidos), cuyos servicios de inteligencia
              artificial procesan lo que el cliente escribe al asesor. Antes de enviárselo, el
              sistema oculta los correos y los números de documento que reconoce.
            </li>
          </Lista>
          <p>
            Al aceptar la autorización, el cliente autoriza el envío de sus datos a estos
            proveedores.
          </p>
        </Seccion>

        <Seccion titulo="6. Cuánto tiempo se guardan">
          <Lista>
            <li>Las conversaciones con el asesor se borran a los 90 días de creadas.</li>
            <li>
              El registro de los cambios de la cotización, de las solicitudes de asesor y de lo que
              se buscó sin encontrar, y la huella de la conexión, a los 90 días.
            </li>
            <li>
              Los datos de la cuenta y las cotizaciones se guardan mientras el cliente tenga su
              cuenta. Si pide suprimirlos, se borran sus datos y las cotizaciones quedan sin ellos,
              solo con sus cifras.
            </li>
            <li>
              Las copias de seguridad cifradas guardan lo anterior hasta unos 6 meses más. Lo
              borrado sale de ellas cuando vencen.
            </li>
          </Lista>
        </Seccion>

        <Seccion titulo="7. Derechos de los titulares">
          <p>Quien es dueño de los datos puede:</p>
          <Lista>
            <li>conocer, actualizar y rectificar sus datos;</li>
            <li>pedir prueba de la autorización que dio;</li>
            <li>saber cómo se han usado sus datos;</li>
            <li>
              revocar la autorización o pedir que se supriman sus datos, cuando no haya un deber
              legal o contractual de conservarlos;
            </li>
            <li>consultar gratis sus datos;</li>
            <li>
              presentar quejas ante la Superintendencia de Industria y Comercio, después de hacer la
              consulta o el reclamo ante Interoffice.
            </li>
          </Lista>
        </Seccion>

        <Seccion titulo="8. Cómo ejercerlos">
          <p>
            El área comercial de Interoffice atiende las consultas y los reclamos en
            comercial@interoffice.com.co. Escriba su nombre, su documento, lo que pide y cómo le
            respondemos.
          </p>
          <Lista>
            <li>
              <strong>Consultas:</strong> se responden en máximo 10 días hábiles desde que llegan.
              Si no se puede en ese plazo, se le avisa el motivo y se responde en máximo 5 días
              hábiles más.
            </li>
            <li>
              <strong>Reclamos</strong> (corregir, actualizar o suprimir datos, o revocar la
              autorización): se responden en máximo 15 días hábiles desde que llegan completos. Si
              no se puede en ese plazo, se le avisa el motivo y se responde en máximo 8 días hábiles
              más. Si falta información, se le pide dentro de los 5 días hábiles siguientes; si
              pasan 2 meses sin recibirla, se entiende que desistió del reclamo.
            </li>
          </Lista>
        </Seccion>

        <Seccion titulo="9. Prueba de la autorización">
          <p>
            El sistema guarda la fecha y la versión del texto que cada cliente aceptó, y aparte, si
            aceptó el seguimiento comercial. Cuando la autorización cambia, el asesor le pide
            aceptarla otra vez antes de seguir.
          </p>
        </Seccion>

        <Seccion titulo="10. Vigencia">
          <p>
            Esta política rige desde el {VIGENTE_DESDE}. Los datos se tratan mientras sigan
            sirviendo a las finalidades de arriba y en los plazos del punto 6. Los cambios se
            publican en esta página con su fecha.
          </p>
        </Seccion>

        <p>
          <Link href="/" className="font-semibold text-accion-osc underline underline-offset-2">
            Volver al asesor
          </Link>
        </p>
      </article>
    </main>
  );
}

function Seccion({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-xl font-bold text-indigo">{titulo}</h2>
      {children}
    </section>
  );
}

function Lista({ children }: { children: ReactNode }) {
  return <ul className="flex list-disc flex-col gap-1.5 pl-6">{children}</ul>;
}

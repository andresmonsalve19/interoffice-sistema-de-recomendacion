import { Document, Page, renderToBuffer, StyleSheet, Text, View } from '@react-pdf/renderer';
import {
  numeroVisible,
  pesos,
  POLITICAS,
  asesorConTelefono,
  type ValoresAjustes,
} from '@interoffice/shared';
import { type DatosCotizacion, type LineaPdf, presentacionOriginal } from './datos.js';
import { fechaCotizacion, textoMotivo } from './textos.js';

const TINTA = '#1f2328';
const SUAVE = '#57606a';
const LINEA = '#d0d7de';

const estilos = StyleSheet.create({
  pagina: {
    paddingTop: 40,
    paddingBottom: 56,
    paddingHorizontal: 40,
    fontFamily: 'Helvetica',
    fontSize: 9,
    color: TINTA,
  },
  // No en la página: un `lineHeight` heredado borra el texto de `render` (número de página) en
  // @react-pdf/renderer 4.9.
  contenido: { lineHeight: 1.35 },
  encabezado: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 18 },
  empresa: { fontFamily: 'Helvetica-Bold', fontSize: 12, marginBottom: 2 },
  suave: { color: SUAVE },
  titulo: { fontFamily: 'Helvetica-Bold', fontSize: 14, textAlign: 'right' },
  derecha: { textAlign: 'right' },
  bloque: { borderWidth: 1, borderColor: LINEA, padding: 8, marginBottom: 14 },
  etiqueta: { fontFamily: 'Helvetica-Bold' },
  fila: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: LINEA,
    paddingVertical: 4,
  },
  cabecera: { fontFamily: 'Helvetica-Bold', borderBottomColor: TINTA },
  codigo: { width: '13%', paddingRight: 4 },
  referencia: { width: '15%', paddingRight: 4 },
  descripcion: { width: '34%', paddingRight: 4 },
  cantidad: { width: '8%', textAlign: 'right', paddingRight: 4 },
  unitario: { width: '15%', textAlign: 'right', paddingRight: 4 },
  importe: { width: '15%', textAlign: 'right' },
  totales: { marginTop: 10, marginLeft: 'auto', width: '45%' },
  filaTotal: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 2 },
  total: { fontFamily: 'Helvetica-Bold', fontSize: 11, borderTopWidth: 1, borderTopColor: TINTA },
  nota: { marginTop: 8, color: SUAVE },
  seccion: { fontFamily: 'Helvetica-Bold', fontSize: 10, marginTop: 18, marginBottom: 6 },
  fragmento: { marginBottom: 6, fontSize: 8 },
  pie: { position: 'absolute', bottom: 24, fontSize: 8, color: SUAVE },
  pieIzquierda: { left: 40 },
  // Con ancho fijo: el texto de `render` se escribe después de medir, y sin ancho queda en cero.
  pieDerecha: { right: 40, width: 120, textAlign: 'right' },
});

function Fila({ linea, textos }: { linea: LineaPdf; textos: ValoresAjustes<'cotizacion'> }) {
  const marca = linea.motivo === null ? '' : ' *';
  return (
    <View style={estilos.fila} wrap={false}>
      <Text style={estilos.codigo}>{linea.codigo ?? '—'}</Text>
      <Text style={estilos.referencia}>{linea.referencia}</Text>
      <View style={estilos.descripcion}>
        <Text>{linea.descripcion}</Text>
        {linea.motivo === null ? null : (
          <Text style={estilos.suave}>{`* ${textoMotivo(linea.motivo, textos)}`}</Text>
        )}
      </View>
      <Text style={estilos.cantidad}>{`${linea.cantidad}${marca}`}</Text>
      <Text style={estilos.unitario}>{pesos(linea.precioUnit)}</Text>
      <Text style={estilos.importe}>{pesos(linea.precioUnit * linea.cantidad)}</Text>
    </View>
  );
}

/**
 * La cotización en PDF (tarea 6.3, ADR-023). Montos de la BD, sin texto de vigencia (context/12
 * B3) y con las condiciones comerciales literales de context/04 (CLAUDE.md regla 6).
 */
export function DocumentoCotizacion({ datos }: { datos: DatosCotizacion }) {
  const numero = numeroVisible(datos.numero);
  const condiciones = POLITICAS.CONDICIONES;
  const conMotivo = datos.lineas.some((l) => l.motivo !== null);
  // Empresa y textos de Configuración (ADR-042); las condiciones siguen literales.
  const { empresa, textos } = datos.presentacion ?? presentacionOriginal();
  return (
    <Document
      title={`Cotización ${numero}`}
      author={empresa.razonSocial}
      subject="Cotización"
      language="es-CO"
    >
      <Page size="LETTER" style={estilos.pagina}>
        <View style={estilos.contenido}>
          <View style={estilos.encabezado}>
            <View>
              <Text style={estilos.empresa}>{empresa.razonSocial}</Text>
              <Text style={estilos.suave}>{empresa.direccionBodega}</Text>
              <Text
                style={estilos.suave}
              >{`Tel. ${empresa.asesores.map(asesorConTelefono).join(' · ')}`}</Text>
              <Text
                style={estilos.suave}
              >{`${empresa.correoComercial} · ${empresa.sitioWeb}`}</Text>
            </View>
            <View>
              <Text style={estilos.titulo}>{`Cotización N.º ${numero}`}</Text>
              <Text style={estilos.derecha}>{fechaCotizacion(datos.fecha)}</Text>
            </View>
          </View>

          {datos.cliente ? (
            <View style={estilos.bloque}>
              <Text>
                <Text style={estilos.etiqueta}>Cliente: </Text>
                {datos.cliente.nombre}
              </Text>
              <Text>
                <Text style={estilos.etiqueta}>Documento: </Text>
                {datos.cliente.documento}
              </Text>
              <Text>
                <Text style={estilos.etiqueta}>Correo: </Text>
                {datos.cliente.correo}
              </Text>
            </View>
          ) : null}

          <View style={[estilos.fila, estilos.cabecera]}>
            <Text style={estilos.codigo}>Código</Text>
            <Text style={estilos.referencia}>Referencia</Text>
            <Text style={estilos.descripcion}>Descripción</Text>
            <Text style={estilos.cantidad}>Cant.</Text>
            <Text style={estilos.unitario}>Valor unitario</Text>
            <Text style={estilos.importe}>Valor total</Text>
          </View>
          {datos.lineas.map((linea, i) => (
            <Fila key={i} linea={linea} textos={textos} />
          ))}

          <View style={estilos.totales} wrap={false}>
            <View style={estilos.filaTotal}>
              <Text>Subtotal</Text>
              <Text>{pesos(datos.totales.subtotal)}</Text>
            </View>
            <View style={estilos.filaTotal}>
              <Text>{`IVA ${datos.ivaPorcentaje} %`}</Text>
              <Text>{pesos(datos.totales.iva)}</Text>
            </View>
            <View style={[estilos.filaTotal, estilos.total]}>
              <Text>Total</Text>
              <Text>{pesos(datos.totales.total)}</Text>
            </View>
          </View>
          <Text style={estilos.nota}>
            Valores en pesos colombianos. Los valores unitarios no incluyen IVA.
          </Text>
          {conMotivo ? <Text style={estilos.nota}>{textos.notaConfirmacion}</Text> : null}

          <Text style={estilos.seccion}>{condiciones.titulo}</Text>
          {condiciones.fragmentos.map((f, i) => (
            <Text key={i} style={estilos.fragmento}>
              {f.texto}
            </Text>
          ))}
        </View>

        <Text style={[estilos.pie, estilos.pieIzquierda]} fixed>
          {`${empresa.razonSocial} · Cotización N.º ${numero}`}
        </Text>
        <Text
          style={[estilos.pie, estilos.pieDerecha]}
          fixed
          render={({ pageNumber, totalPages }) => `Página ${pageNumber} de ${totalPages}`}
        />
      </Page>
    </Document>
  );
}

/** El PDF de la cotización, en memoria. */
export async function generarPdf(datos: DatosCotizacion): Promise<Buffer> {
  return renderToBuffer(<DocumentoCotizacion datos={datos} />);
}

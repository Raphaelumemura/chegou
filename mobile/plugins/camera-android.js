// Ajustes no Android para o botão "Tirar foto" do /app/ funcionar dentro da WebView.
// 1. <queries>: sem declarar que usa o app de câmera, o Android 11+ diz que ele não existe e o botão não faz nada.
// 2. A WebView grava cada foto na pasta do app e não apaga. Ao voltar para o app, as de mais de 1 hora saem:
//    a foto já foi enviada, e a etiqueta tem dados do morador.
// A permissão CAMERA fica de fora de propósito (app.json): quem tira a foto é o app de câmera do celular,
// e declarada sem ser concedida ela faz a WebView recusar a câmera.
const { withAndroidManifest, withMainActivity } = require('expo/config-plugins');

const CAMERA = 'android.media.action.IMAGE_CAPTURE';
const MARCA = '// chegou: apaga fotos antigas';
const LIMPEZA = `
  ${MARCA}
  override fun onResume() {
    super.onResume()
    val limite = System.currentTimeMillis() - 60 * 60 * 1000
    getExternalFilesDir(null)?.listFiles()
      ?.filter { it.isFile && it.name.startsWith("image-") && it.lastModified() < limite }
      ?.forEach { it.delete() }
  }
`;

const comCamera = (config) => withAndroidManifest(config, (c) => {
  const { manifest } = c.modResults;
  manifest.queries = manifest.queries || [];
  if (!JSON.stringify(manifest.queries).includes(CAMERA)) {
    manifest.queries.push({ intent: [{ action: [{ $: { 'android:name': CAMERA } }] }] });
  }
  return c;
});

const comLimpeza = (config) => withMainActivity(config, (c) => {
  const codigo = c.modResults.contents;
  if (codigo.includes(MARCA)) return c;
  const classe = /class MainActivity\s*:\s*ReactActivity\(\)\s*\{/;
  if (!classe.test(codigo) || codigo.includes('fun onResume')) throw new Error('MainActivity mudou: revise plugins/camera-android.js');
  c.modResults.contents = codigo.replace(classe, (m) => m + LIMPEZA);
  return c;
});

module.exports = (config) => comLimpeza(comCamera(config));

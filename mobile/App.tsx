// Chegou para Android: abre o app da portaria (chegou.k7.app.br/app/) em tela cheia.
// As telas são as do site: mudou o site, o app já abre com a mudança, sem gerar APK novo.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, KeyboardAvoidingView, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewNavigation } from 'react-native-webview';

const SITE = 'https://chegou.k7.app.br';
const INICIO = `${SITE}/app/`;

export default function App() {
  const web = useRef<WebView>(null);
  const podeVoltar = useRef(false);
  const [vez, setVez] = useState(0); // muda para criar a WebView de novo

  const recomecar = useCallback(() => {
    podeVoltar.current = false;
    setVez((v) => v + 1);
  }, []);

  useEffect(() => {
    const voltar = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!podeVoltar.current) return false; // na primeira tela, o botão voltar sai do app
      web.current?.goBack();
      return true;
    });
    return () => voltar.remove();
  }, []);

  /** Só o Chegou abre aqui dentro; e-mail, telefone e outros sites vão para o app do celular. */
  const podeAbrir = useCallback(({ url }: { url: string }) => {
    if (url === SITE || url.startsWith(`${SITE}/`) || url === 'about:blank') return true;
    if (/^(https|mailto|tel):/.test(url)) Linking.openURL(url).catch(() => {});
    return false;
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <SafeAreaView style={estilo.tela}>
        <KeyboardAvoidingView style={estilo.tela} behavior="padding">
          <WebView
            key={vez}
            ref={web}
            source={{ uri: INICIO }}
            originWhitelist={['*']} // quem decide é podeAbrir
            onShouldStartLoadWithRequest={podeAbrir}
            onNavigationStateChange={(n: WebViewNavigation) => { podeVoltar.current = n.canGoBack; }}
            onRenderProcessGone={recomecar} // o Android fechou a página para liberar memória
            applicationNameForUserAgent="ChegouApp/1" // o site esconde o convite de instalação (pwa.js)
            setSupportMultipleWindows={false}
            allowFileAccess={false}
            mixedContentMode="never"
            startInLoadingState
            renderLoading={() => <View style={estilo.aviso}><ActivityIndicator size="large" color="#F26B1D" /></View>}
            renderError={() => (
              <View style={estilo.aviso}>
                <Text style={estilo.titulo}>Sem conexão</Text>
                <Text style={estilo.texto}>Confira a internet do celular e tente de novo.</Text>
                <Pressable style={estilo.botao} onPress={recomecar} accessibilityRole="button">
                  <Text style={estilo.botaoTexto}>Tentar de novo</Text>
                </Pressable>
              </View>
            )}
          />
        </KeyboardAvoidingView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const estilo = StyleSheet.create({
  tela: { flex: 1, backgroundColor: '#FFFFFF' },
  aviso: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: '#FFF8F3' },
  titulo: { fontSize: 22, fontWeight: '700', color: '#16181D', marginBottom: 6 },
  texto: { fontSize: 16, color: '#5B6170', textAlign: 'center', marginBottom: 20 },
  botao: { backgroundColor: '#F26B1D', borderRadius: 12, paddingVertical: 14, paddingHorizontal: 26 },
  botaoTexto: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
});

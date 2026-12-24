const express = require('express');
const multer = require('multer');
const { authMiddleware, somenteAdmin } = require('../middlewares/authMiddleware');
const auth = require('../controllers/authController');
const condominio = require('../controllers/condominioController');
const moradores = require('../controllers/moradoresController');
const resumo = require('../controllers/resumoController');
const porteiros = require('../controllers/porteirosController');
const encomendas = require('../controllers/encomendasController');
const fotos = require('../controllers/fotosController');
const etiquetas = require('../controllers/etiquetasController');
const testes = require('../controllers/testesController');
const webhook = require('../controllers/webhookController');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 }, // a Meta aceita imagem de até 5 MB; o resto é margem para recusar com mensagem clara
  fileFilter: (req, file, cb) => cb(null, ['image/jpeg', 'image/png'].includes(file.mimetype)),
});

function fotoAteCincoMb(req, res, next) {
  if (req.file && req.file.size > 5 * 1024 * 1024) {
    return res.status(400).json({ ok: false, error: 'A foto passa de 5 MB. Tire com qualidade menor.' });
  }
  return next();
}

const router = express.Router();

// Públicas
router.get('/webhook/meta', webhook.verify);
router.post('/webhook/meta', webhook.receive);
router.post('/auth/login', auth.login);
router.post('/auth/convite', auth.convite);
router.post('/auth/criar-senha', auth.criarSenha);

// Teste grátis: o Brabo registra (chave combinada) e quem tem o link do pedido decide
router.post('/testes', testes.somenteBrabo, testes.create);
router.get('/testes/pedido', testes.comLink, testes.get);
router.post('/testes/pedido/aprovar', testes.comLink, testes.aprovar);
router.post('/testes/pedido/recusar', testes.comLink, testes.recusar);
router.post('/testes/pedido/reenviar', testes.comLink, testes.reenviar);

// Logadas (condomínio vem do token)
router.use(authMiddleware);

router.get('/condominio', condominio.get);
router.put('/condominio', somenteAdmin, condominio.update);

router.get('/moradores', moradores.list);
router.get('/admin/resumo', somenteAdmin, resumo.get);
router.get('/admin/moradores', somenteAdmin, moradores.listAdmin);
router.post('/moradores/importar', somenteAdmin, moradores.importar);
router.post('/moradores', somenteAdmin, moradores.create);
router.put('/moradores/:id', somenteAdmin, moradores.update);
router.delete('/moradores/:id', somenteAdmin, moradores.remove);
router.post('/moradores/:id/reenviar-cadastro', somenteAdmin, moradores.reenviarCadastro);
router.post('/moradores/:id/voltar-avisos', somenteAdmin, moradores.voltarAvisos);
router.post('/moradores/:id/reativar', somenteAdmin, moradores.reativar);

router.get('/porteiros', somenteAdmin, porteiros.list);
router.post('/porteiros', somenteAdmin, porteiros.create);
router.put('/porteiros/:id', somenteAdmin, porteiros.update);

router.get('/encomendas', encomendas.list);
router.post('/encomendas', upload.single('foto'), fotoAteCincoMb, encomendas.create);
router.post('/encomendas/retirada', encomendas.retirada);
router.get('/encomendas/alertas', encomendas.alertas);
router.get('/encomendas/entregas', encomendas.entregas);
router.get('/encomendas/entregadores', somenteAdmin, encomendas.entregadores);
router.get('/encomendas/:id', encomendas.get);
router.get('/encomendas/:id/foto', encomendas.foto);
router.post('/encomendas/:id/entrega', encomendas.entregar);
router.post('/encomendas/:id/alerta/resolver', encomendas.resolverAlerta);

// Fotos tiradas no celular, à espera do registro no computador
router.get('/fotos', fotos.list);
router.post('/fotos', upload.single('foto'), fotoAteCincoMb, fotos.create);
router.get('/fotos/:id/imagem', fotos.imagem);
router.delete('/fotos/:id', fotos.remove);

// Leitura automática da etiqueta
router.post('/etiquetas/ler', upload.single('foto'), fotoAteCincoMb, etiquetas.ler);

module.exports = router;

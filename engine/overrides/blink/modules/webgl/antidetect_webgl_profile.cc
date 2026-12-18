#include "third_party/blink/renderer/modules/webgl/antidetect_webgl_profile.h"

#include <algorithm>
#include <array>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "base/values.h"
#include "gpu/GLES2/gl2extchromium.h"
#include "third_party/blink/renderer/bindings/modules/v8/webgl_any.h"
#include "third_party/blink/renderer/core/typed_arrays/dom_typed_array.h"
#include "third_party/blink/renderer/modules/webgl/webgl_program.h"
#include "third_party/blink/renderer/modules/webgl/webgl_shader.h"
#include "third_party/blink/renderer/modules/webgl/webgl_shader_precision_format.h"
#include "third_party/blink/renderer/platform/antidetect/device_profile.h"
#include "third_party/blink/renderer/platform/graphics/graphics_types_3d.h"
#include "third_party/blink/renderer/platform/heap/garbage_collected.h"

namespace blink::antidetect {

namespace {

struct NamedEnum {
  const char* name;
  GLenum value;
};

// The parameters a GPU profile may claim. The *_BITS, SAMPLES and
// SAMPLE_BUFFERS values follow the context attributes, so the host answers.
constexpr auto kParameters = std::to_array<NamedEnum>({
    {"ALIASED_LINE_WIDTH_RANGE", GL_ALIASED_LINE_WIDTH_RANGE},
    {"ALIASED_POINT_SIZE_RANGE", GL_ALIASED_POINT_SIZE_RANGE},
    {"MAX_COMBINED_TEXTURE_IMAGE_UNITS", GL_MAX_COMBINED_TEXTURE_IMAGE_UNITS},
    {"MAX_CUBE_MAP_TEXTURE_SIZE", GL_MAX_CUBE_MAP_TEXTURE_SIZE},
    {"MAX_FRAGMENT_UNIFORM_VECTORS", GL_MAX_FRAGMENT_UNIFORM_VECTORS},
    {"MAX_RENDERBUFFER_SIZE", GL_MAX_RENDERBUFFER_SIZE},
    {"MAX_TEXTURE_IMAGE_UNITS", GL_MAX_TEXTURE_IMAGE_UNITS},
    {"MAX_TEXTURE_SIZE", GL_MAX_TEXTURE_SIZE},
    {"MAX_VARYING_VECTORS", GL_MAX_VARYING_VECTORS},
    {"MAX_VERTEX_ATTRIBS", GL_MAX_VERTEX_ATTRIBS},
    {"MAX_VERTEX_TEXTURE_IMAGE_UNITS", GL_MAX_VERTEX_TEXTURE_IMAGE_UNITS},
    {"MAX_VERTEX_UNIFORM_VECTORS", GL_MAX_VERTEX_UNIFORM_VECTORS},
    {"MAX_VIEWPORT_DIMS", GL_MAX_VIEWPORT_DIMS},
    {"SUBPIXEL_BITS", GL_SUBPIXEL_BITS},
    {"VERSION", GL_VERSION},
    {"SHADING_LANGUAGE_VERSION", GL_SHADING_LANGUAGE_VERSION},
    {"VENDOR", GL_VENDOR},
    {"RENDERER", GL_RENDERER},
    {"MAX_TEXTURE_MAX_ANISOTROPY_EXT", GL_MAX_TEXTURE_MAX_ANISOTROPY_EXT},
    {"MAX_DRAW_BUFFERS", GL_MAX_DRAW_BUFFERS_EXT},
    {"MAX_COLOR_ATTACHMENTS", GL_MAX_COLOR_ATTACHMENTS_EXT},
    {"MAX_3D_TEXTURE_SIZE", GL_MAX_3D_TEXTURE_SIZE},
    {"MAX_ARRAY_TEXTURE_LAYERS", GL_MAX_ARRAY_TEXTURE_LAYERS},
    {"MAX_CLIENT_WAIT_TIMEOUT_WEBGL", GC3D_MAX_CLIENT_WAIT_TIMEOUT_WEBGL},
    {"MAX_COMBINED_FRAGMENT_UNIFORM_COMPONENTS",
     GL_MAX_COMBINED_FRAGMENT_UNIFORM_COMPONENTS},
    {"MAX_COMBINED_UNIFORM_BLOCKS", GL_MAX_COMBINED_UNIFORM_BLOCKS},
    {"MAX_COMBINED_VERTEX_UNIFORM_COMPONENTS",
     GL_MAX_COMBINED_VERTEX_UNIFORM_COMPONENTS},
    {"MAX_ELEMENT_INDEX", GL_MAX_ELEMENT_INDEX},
    {"MAX_ELEMENTS_INDICES", GL_MAX_ELEMENTS_INDICES},
    {"MAX_ELEMENTS_VERTICES", GL_MAX_ELEMENTS_VERTICES},
    {"MAX_FRAGMENT_INPUT_COMPONENTS", GL_MAX_FRAGMENT_INPUT_COMPONENTS},
    {"MAX_FRAGMENT_UNIFORM_BLOCKS", GL_MAX_FRAGMENT_UNIFORM_BLOCKS},
    {"MAX_FRAGMENT_UNIFORM_COMPONENTS", GL_MAX_FRAGMENT_UNIFORM_COMPONENTS},
    {"MAX_PROGRAM_TEXEL_OFFSET", GL_MAX_PROGRAM_TEXEL_OFFSET},
    {"MIN_PROGRAM_TEXEL_OFFSET", GL_MIN_PROGRAM_TEXEL_OFFSET},
    {"MAX_SAMPLES", GL_MAX_SAMPLES},
    {"MAX_SERVER_WAIT_TIMEOUT", GL_MAX_SERVER_WAIT_TIMEOUT},
    {"MAX_TEXTURE_LOD_BIAS", GL_MAX_TEXTURE_LOD_BIAS},
    {"MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS",
     GL_MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS},
    {"MAX_TRANSFORM_FEEDBACK_SEPARATE_ATTRIBS",
     GL_MAX_TRANSFORM_FEEDBACK_SEPARATE_ATTRIBS},
    {"MAX_TRANSFORM_FEEDBACK_SEPARATE_COMPONENTS",
     GL_MAX_TRANSFORM_FEEDBACK_SEPARATE_COMPONENTS},
    {"MAX_UNIFORM_BLOCK_SIZE", GL_MAX_UNIFORM_BLOCK_SIZE},
    {"MAX_UNIFORM_BUFFER_BINDINGS", GL_MAX_UNIFORM_BUFFER_BINDINGS},
    {"MAX_VARYING_COMPONENTS", GL_MAX_VARYING_COMPONENTS},
    {"MAX_VERTEX_OUTPUT_COMPONENTS", GL_MAX_VERTEX_OUTPUT_COMPONENTS},
    {"MAX_VERTEX_UNIFORM_BLOCKS", GL_MAX_VERTEX_UNIFORM_BLOCKS},
    {"MAX_VERTEX_UNIFORM_COMPONENTS", GL_MAX_VERTEX_UNIFORM_COMPONENTS},
    {"UNIFORM_BUFFER_OFFSET_ALIGNMENT", GL_UNIFORM_BUFFER_OFFSET_ALIGNMENT},
});

constexpr auto kShaderTypes = std::to_array<NamedEnum>({
    {"VERTEX_SHADER", GL_VERTEX_SHADER},
    {"FRAGMENT_SHADER", GL_FRAGMENT_SHADER},
});

constexpr auto kPrecisionTypes = std::to_array<NamedEnum>({
    {"LOW_FLOAT", GL_LOW_FLOAT},
    {"MEDIUM_FLOAT", GL_MEDIUM_FLOAT},
    {"HIGH_FLOAT", GL_HIGH_FLOAT},
    {"LOW_INT", GL_LOW_INT},
    {"MEDIUM_INT", GL_MEDIUM_INT},
    {"HIGH_INT", GL_HIGH_INT},
});

const char* NameOf(base::span<const NamedEnum> table, GLenum value) {
  for (const NamedEnum& entry : table) {
    if (entry.value == value) {
      return entry.name;
    }
  }
  return nullptr;
}

const char* Block(bool webgl2) {
  return webgl2 ? "webgl2" : "webgl";
}

bool HasWebGL2Block() {
  return DeviceProfile::Get().GetDict("webgl2") != nullptr;
}

// The claimed value of one parameter. A WebGL2 context without a webgl2 block
// reads the WebGL1 value, except the two version strings.
const base::Value* ClaimedValue(bool webgl2, GLenum pname) {
  const char* name = NameOf(kParameters, pname);
  if (!name) {
    return nullptr;
  }
  const bool own_block = !webgl2 || HasWebGL2Block();
  if (!own_block && (pname == GL_VERSION || pname == GL_SHADING_LANGUAGE_VERSION)) {
    return nullptr;
  }
  const base::DictValue* parameters = DeviceProfile::Get().GetDict(
      std::string(own_block ? Block(webgl2) : "webgl") + ".parameters");
  return parameters ? parameters->Find(name) : nullptr;
}

const base::ListValue* ClaimedExtensions(bool webgl2) {
  if (webgl2 && !HasWebGL2Block()) {
    return nullptr;
  }
  return DeviceProfile::Get().GetList(std::string(Block(webgl2)) +
                                      ".extensions");
}

template <typename Number>
std::optional<std::vector<Number>> NumberList(const base::Value& value) {
  const base::ListValue* list = value.GetIfList();
  if (!list) {
    return std::nullopt;
  }
  std::vector<Number> out;
  for (const base::Value& item : *list) {
    std::optional<double> number = item.GetIfDouble();
    if (!number) {
      return std::nullopt;
    }
    out.push_back(static_cast<Number>(*number));
  }
  return out;
}

}  // namespace

ScriptValue ClaimedParameter(ScriptState* script_state,
                             bool webgl2,
                             GLenum pname,
                             ScriptValue host) {
  const base::Value* claim = ClaimedValue(webgl2, pname);
  if (!claim || host.IsEmpty() || host.IsNull()) {
    return host;
  }
  v8::Isolate* isolate = script_state->GetIsolate();
  v8::Local<v8::Value> kind = host.V8Value();
  if (kind->IsString()) {
    if (const std::string* text = claim->GetIfString()) {
      return WebGLAny(script_state, String::FromUtf8(*text));
    }
  } else if (kind->IsNumber()) {
    if (std::optional<double> number = claim->GetIfDouble()) {
      return ScriptValue(isolate, v8::Number::New(isolate, *number));
    }
  } else if (kind->IsFloat32Array()) {
    if (auto numbers = NumberList<float>(*claim)) {
      return WebGLAny(script_state, DOMFloat32Array::Create(*numbers));
    }
  } else if (kind->IsInt32Array()) {
    if (auto numbers = NumberList<int32_t>(*claim)) {
      return WebGLAny(script_state, DOMInt32Array::Create(*numbers));
    }
  }
  return host;
}

GLint ClaimedLimit(bool webgl2, GLenum pname, GLint host, size_t component) {
  const base::Value* claim = ClaimedValue(webgl2, pname);
  if (!claim) {
    return host;
  }
  std::optional<double> number = claim->GetIfDouble();
  if (const base::ListValue* list = claim->GetIfList()) {
    number = component < list->size() ? (*list)[component].GetIfDouble()
                                      : std::nullopt;
  }
  if (!number || *number < 0) {
    return host;
  }
  return std::min(host, static_cast<GLint>(*number));
}

bool ExtensionClaimed(bool webgl2, const String& name) {
  const base::ListValue* claimed = ClaimedExtensions(webgl2);
  if (!claimed) {
    return true;
  }
  const std::string utf8 = name.Utf8();
  return std::ranges::any_of(*claimed, [&utf8](const base::Value& item) {
    const std::string* text = item.GetIfString();
    return text && *text == utf8;
  });
}

void OrderAsClaimed(bool webgl2, Vector<String>& names) {
  const base::ListValue* claimed = ClaimedExtensions(webgl2);
  if (!claimed) {
    return;
  }
  auto rank = [claimed](const String& name) {
    const std::string utf8 = name.Utf8();
    for (size_t i = 0; i < claimed->size(); ++i) {
      const std::string* text = (*claimed)[i].GetIfString();
      if (text && *text == utf8) {
        return i;
      }
    }
    return claimed->size();
  };
  std::stable_sort(names.begin(), names.end(),
                   [&rank](const String& a, const String& b) {
                     return rank(a) < rank(b);
                   });
}

WebGLShaderPrecisionFormat* ClaimedPrecision(bool webgl2,
                                             GLenum shader_type,
                                             GLenum precision_type) {
  const char* shader = NameOf(kShaderTypes, shader_type);
  const char* precision = NameOf(kPrecisionTypes, precision_type);
  if (!shader || !precision) {
    return nullptr;
  }
  const DeviceProfile& profile = DeviceProfile::Get();
  const base::DictValue* table = nullptr;
  if (webgl2) {
    table = profile.GetDict("webgl2.shaderPrecision");
  }
  if (!table) {
    table = profile.GetDict("webgl.shaderPrecision");
  }
  const base::DictValue* entry =
      table ? table->FindDict(std::string(shader) + "." + precision) : nullptr;
  if (!entry) {
    return nullptr;
  }
  std::optional<int> range_min = entry->FindInt("rangeMin");
  std::optional<int> range_max = entry->FindInt("rangeMax");
  std::optional<int> bits = entry->FindInt("precision");
  if (!range_min || !range_max || !bits) {
    return nullptr;
  }
  return MakeGarbageCollected<WebGLShaderPrecisionFormat>(*range_min,
                                                          *range_max, *bits);
}

namespace {

// The rows and the components per row of one uniform of `type`, or 0 rows for
// a sampler, which counts against the texture unit limits instead.
struct UniformShape {
  int rows;
  int columns;
};

UniformShape ShapeOf(GLenum type) {
  switch (type) {
    case GL_FLOAT_VEC2:
    case GL_INT_VEC2:
    case GL_UNSIGNED_INT_VEC2:
    case GL_BOOL_VEC2:
      return {1, 2};
    case GL_FLOAT_VEC3:
    case GL_INT_VEC3:
    case GL_UNSIGNED_INT_VEC3:
    case GL_BOOL_VEC3:
      return {1, 3};
    case GL_FLOAT_VEC4:
    case GL_INT_VEC4:
    case GL_UNSIGNED_INT_VEC4:
    case GL_BOOL_VEC4:
      return {1, 4};
    case GL_FLOAT_MAT2:
      return {2, 2};
    case GL_FLOAT_MAT3:
      return {3, 3};
    case GL_FLOAT_MAT4:
      return {4, 4};
    case GL_FLOAT_MAT2x3:
      return {2, 3};
    case GL_FLOAT_MAT2x4:
      return {2, 4};
    case GL_FLOAT_MAT3x2:
      return {3, 2};
    case GL_FLOAT_MAT3x4:
      return {3, 4};
    case GL_FLOAT_MAT4x2:
      return {4, 2};
    case GL_FLOAT_MAT4x3:
      return {4, 3};
    case GL_FLOAT:
    case GL_INT:
    case GL_UNSIGNED_INT:
    case GL_BOOL:
      return {1, 1};
    default:
      return {0, 0};
  }
}

// The rows of each width that one stage uses.
struct StageUse {
  std::array<int, 5> rows_of_width = {0, 0, 0, 0, 0};
  int samplers = 0;

  // The fewest uniform vectors that hold the rows (GLSL ES 1.00 appendix A.7).
  // The real packer can need more, never fewer, so a program over this count
  // fails on the real GPU too.
  int MinimumVectors() const {
    int vectors = rows_of_width[4] + rows_of_width[3] +
                  (rows_of_width[2] + 1) / 2;
    int free_scalars = rows_of_width[3] + (rows_of_width[2] % 2) * 2;
    int scalars = std::max(0, rows_of_width[1] - free_scalars);
    return vectors + (scalars + 3) / 4;
  }
};

bool IsIdentifierChar(char c) {
  return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
         (c >= '0' && c <= '9') || c == '_';
}

// A declaration alone is one mention. A stage uses the uniform when its source
// names it at least twice, which keeps the count a lower bound.
bool StageUses(const std::string& source, const std::string& name) {
  int mentions = 0;
  for (size_t at = source.find(name); at != std::string::npos;
       at = source.find(name, at + 1)) {
    const bool start = at == 0 || !IsIdentifierChar(source[at - 1]);
    const size_t end = at + name.size();
    const bool stop = end >= source.size() || !IsIdentifierChar(source[end]);
    if (start && stop && ++mentions >= 2) {
      return true;
    }
  }
  return false;
}

bool IsSampler(GLenum type) {
  switch (type) {
    case GL_SAMPLER_2D:
    case GL_SAMPLER_CUBE:
    case GL_SAMPLER_3D:
    case GL_SAMPLER_2D_SHADOW:
    case GL_SAMPLER_2D_ARRAY:
    case GL_SAMPLER_2D_ARRAY_SHADOW:
    case GL_SAMPLER_CUBE_SHADOW:
    case GL_INT_SAMPLER_2D:
    case GL_INT_SAMPLER_3D:
    case GL_INT_SAMPLER_CUBE:
    case GL_INT_SAMPLER_2D_ARRAY:
    case GL_UNSIGNED_INT_SAMPLER_2D:
    case GL_UNSIGNED_INT_SAMPLER_3D:
    case GL_UNSIGNED_INT_SAMPLER_CUBE:
    case GL_UNSIGNED_INT_SAMPLER_2D_ARRAY:
    case GL_SAMPLER_EXTERNAL_OES:
      return true;
    default:
      return false;
  }
}

std::string SourceOf(WebGLProgram* program, GLenum type) {
  WebGLShader* shader = program->GetAttachedShader(type);
  return shader ? shader->Source().Utf8() : std::string();
}

struct StageLimits {
  GLenum vectors;
  GLenum samplers;
};

}  // namespace

bool ProgramExceedsClaim(gpu::gles2::GLES2Interface* gl,
                         GLuint program_id,
                         bool webgl2,
                         WebGLProgram* program) {
  constexpr StageLimits kVertex = {GL_MAX_VERTEX_UNIFORM_VECTORS,
                                   GL_MAX_VERTEX_TEXTURE_IMAGE_UNITS};
  constexpr StageLimits kFragment = {GL_MAX_FRAGMENT_UNIFORM_VECTORS,
                                     GL_MAX_TEXTURE_IMAGE_UNITS};
  // Only a claim below the host limit changes the link result.
  auto lowered = [gl, webgl2](GLenum pname) {
    GLint host = 0;
    gl->GetIntegerv(pname, &host);
    return ClaimedLimit(webgl2, pname, host) < host;
  };
  if (!program || !gl ||
      !(lowered(kVertex.vectors) || lowered(kVertex.samplers) ||
        lowered(kFragment.vectors) || lowered(kFragment.samplers))) {
    return false;
  }
  GLint linked = 0;
  gl->GetProgramiv(program_id, GL_LINK_STATUS, &linked);
  GLint count = 0;
  gl->GetProgramiv(program_id, GL_ACTIVE_UNIFORMS, &count);
  GLint max_name = 0;
  gl->GetProgramiv(program_id, GL_ACTIVE_UNIFORM_MAX_LENGTH, &max_name);
  if (!linked || count <= 0 || max_name <= 0) {
    return false;
  }
  const std::string vertex_source = SourceOf(program, GL_VERTEX_SHADER);
  const std::string fragment_source = SourceOf(program, GL_FRAGMENT_SHADER);
  StageUse vertex;
  StageUse fragment;
  std::vector<char> name(max_name);
  for (GLint i = 0; i < count; ++i) {
    GLuint index = static_cast<GLuint>(i);
    if (webgl2) {
      GLint block = -1;
      gl->GetActiveUniformsiv(program_id, 1, &index, GL_UNIFORM_BLOCK_INDEX,
                              &block);
      if (block >= 0) {
        continue;
      }
    }
    GLsizei length = 0;
    GLint size = 0;
    GLenum type = 0;
    gl->GetActiveUniform(program_id, index, max_name, &length, &size, &type,
                         name.data());
    std::string base(name.data(), std::max<GLsizei>(length, 0));
    base = base.substr(0, base.find_first_of("[."));
    const UniformShape shape = ShapeOf(type);
    for (StageUse* stage : {&vertex, &fragment}) {
      const std::string& source =
          stage == &vertex ? vertex_source : fragment_source;
      if (!StageUses(source, base)) {
        continue;
      }
      if (IsSampler(type)) {
        stage->samplers += size;
      } else if (shape.rows > 0) {
        stage->rows_of_width[shape.columns] += shape.rows * size;
      }
    }
  }
  auto exceeds = [gl, webgl2](const StageUse& use, StageLimits limits) {
    GLint host_vectors = 0;
    GLint host_samplers = 0;
    gl->GetIntegerv(limits.vectors, &host_vectors);
    gl->GetIntegerv(limits.samplers, &host_samplers);
    return use.MinimumVectors() >
               ClaimedLimit(webgl2, limits.vectors, host_vectors) ||
           use.samplers > ClaimedLimit(webgl2, limits.samplers, host_samplers);
  };
  return exceeds(vertex, kVertex) || exceeds(fragment, kFragment);
}

}  // namespace blink::antidetect

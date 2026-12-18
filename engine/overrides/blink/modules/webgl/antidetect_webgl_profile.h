// The claimed WebGL data of the device config (hardware-leaks spec D7, D8). A
// WebGL1 context reads the config webgl block, a WebGL2 context the webgl2
// block. Without a webgl2 block a WebGL2 context reads the WebGL1 limits and
// precision, and keeps the host extension list. Without a config every answer
// is the host one.

#ifndef THIRD_PARTY_BLINK_RENDERER_MODULES_WEBGL_ANTIDETECT_WEBGL_PROFILE_H_
#define THIRD_PARTY_BLINK_RENDERER_MODULES_WEBGL_ANTIDETECT_WEBGL_PROFILE_H_

#include "gpu/command_buffer/client/gles2_interface.h"
#include "third_party/blink/renderer/bindings/core/v8/script_value.h"
#include "third_party/blink/renderer/platform/bindings/script_state.h"
#include "third_party/blink/renderer/platform/wtf/text/wtf_string.h"
#include "third_party/blink/renderer/platform/wtf/vector.h"

namespace blink {

class WebGLProgram;
class WebGLShaderPrecisionFormat;

namespace antidetect {

// The claimed value of `pname` in the JavaScript type of `host`. `host` is the
// stock answer: a null host answer (an enum the context rejects) stays null.
ScriptValue ClaimedParameter(ScriptState* script_state,
                             bool webgl2,
                             GLenum pname,
                             ScriptValue host);

// min(host, claim) for a limit the context enforces, or `host` without a
// claim. `component` picks one value of an array limit (MAX_VIEWPORT_DIMS).
GLint ClaimedLimit(bool webgl2, GLenum pname, GLint host, size_t component = 0);

// False when the claimed list of the context version omits the extension.
bool ExtensionClaimed(bool webgl2, const String& name);

// Puts the names in the order of the claimed list.
void OrderAsClaimed(bool webgl2, Vector<String>& names);

// The claimed precision, or null to keep the host one.
WebGLShaderPrecisionFormat* ClaimedPrecision(bool webgl2,
                                             GLenum shader_type,
                                             GLenum precision_type);

// True when a program that the host linked uses more uniform vectors or
// samplers in one stage than the claimed limits allow. The real GPU refuses
// to link such a program.
bool ProgramExceedsClaim(gpu::gles2::GLES2Interface* gl,
                         GLuint program_id,
                         bool webgl2,
                         WebGLProgram* program);

}  // namespace antidetect
}  // namespace blink

#endif  // THIRD_PARTY_BLINK_RENDERER_MODULES_WEBGL_ANTIDETECT_WEBGL_PROFILE_H_

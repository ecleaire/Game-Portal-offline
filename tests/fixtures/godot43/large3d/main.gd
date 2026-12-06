extends Node3D
func _ready():
 await RenderingServer.frame_post_draw
 if get_viewport().get_camera_3d() == $Camera and $Box.mesh != null:
  print("GODOT_3D_FIXTURE_READY")

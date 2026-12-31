"""Builds the Flappy Cake sprites in Blender and renders them to ../assets.

    blender -b --python art/render_sprites.py

Each sprite gets its own scene (Cake, Cake Blink, Candle), and the file is also
saved as art/flappy-cake.blend so the scenes can be opened and tweaked by hand.

Scale: 1 Blender unit = 10 game pixels, rendered at 4 image pixels per game
pixel. The game (game.js, SPRITES) relies on the sizes and anchors set here.
"""

import math
import os
import random

import bpy
import bmesh
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'assets')
PX_PER_UNIT = 40

# Candle sprite layout, in game pixels: the wax end sits CANDLE_ABOVE from the
# top of the image, followed by one candle body tile height of wax (with the
# drips), then one clean tile that repeats down the rest of the candle.
CANDLE_WIDTH = 60
CANDLE_ABOVE = 20
CANDLE_TILE = 68
# Camera tilt so the top of the candle shows as an ellipse (height/width 0.32)
CANDLE_TILT = math.degrees(math.asin(0.32))
CAKE_SIZE = 72
CAKE_TILT = 12

# FLAPPY_SAMPLES=16 gives a quick preview
SAMPLES = int(os.environ.get('FLAPPY_SAMPLES', 256))


def linear(hex_color):
    h = hex_color.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c) + (1.0,)


def material(name, color, rough=0.5, coat=0.0, sss=0.0, emission=None, strength=0.0, bump=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    p = nodes['Principled BSDF']
    p.inputs['Base Color'].default_value = linear(color)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Coat Weight'].default_value = coat
    if sss:
        p.inputs['Subsurface Weight'].default_value = sss
        p.inputs['Subsurface Radius'].default_value = (1.0, 0.35, 0.3)
        p.inputs['Subsurface Scale'].default_value = 0.15
    if emission:
        p.inputs['Emission Color'].default_value = linear(emission)
        p.inputs['Emission Strength'].default_value = strength
    if bump:
        # Fine noise bump for the porous look of sponge
        noise = nodes.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value = 18.0
        noise.inputs['Detail'].default_value = 6.0
        b = nodes.new('ShaderNodeBump')
        b.inputs['Strength'].default_value = bump
        links.new(noise.outputs['Fac'], b.inputs['Height'])
        links.new(b.outputs['Normal'], p.inputs['Normal'])
    return mat


def link(scene, obj, mat=None):
    scene.collection.objects.link(obj)
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


def smooth(mesh):
    for poly in mesh.polygons:
        poly.use_smooth = True


def rounded_box(scene, name, size, location, radius, mat):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co = Vector((v.co.x * size[0], v.co.y * size[1], v.co.z * size[2]))
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    bevel = obj.modifiers.new('Bevel', 'BEVEL')
    bevel.width = radius
    bevel.segments = 8
    bevel.limit_method = 'NONE'
    smooth(mesh)
    return link(scene, obj, mat)


def sphere(scene, name, radius, location, mat, scale=(1, 1, 1)):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=32, v_segments=16, radius=radius)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    smooth(mesh)
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    obj.scale = scale
    return link(scene, obj, mat)


def cylinder(scene, name, radius, depth, location, mat, segments=64, rotation=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segments, radius1=radius, radius2=radius, depth=depth)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    smooth(mesh)
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    obj.rotation_euler = rotation
    return link(scene, obj, mat)


def tube(scene, name, points, thickness, mat, closed=False):
    curve = bpy.data.curves.new(name, 'CURVE')
    curve.dimensions = '3D'
    curve.bevel_depth = thickness
    curve.bevel_resolution = 6
    curve.use_fill_caps = True
    spline = curve.splines.new('POLY')
    spline.points.add(len(points) - 1)
    for p, co in zip(spline.points, points):
        p.co = (*co, 1.0)
    spline.use_cyclic_u = closed
    spline.use_smooth = True
    return link(scene, bpy.data.objects.new(name, curve), mat)


def arc(center, radius, start_deg, end_deg, steps=24, plane='xz'):
    cx, cy, cz = center
    pts = []
    for i in range(steps + 1):
        a = math.radians(start_deg + (end_deg - start_deg) * i / steps)
        if plane == 'xz':
            pts.append((cx + radius * math.cos(a), cy, cz + radius * math.sin(a)))
        else:
            pts.append((cx + radius * math.cos(a), cy + radius * math.sin(a), cz))
    return pts


def sun(scene, name, direction, color, strength, angle=12):
    data = bpy.data.lights.new(name, 'SUN')
    data.energy = strength
    data.color = linear(color)[:3]
    data.angle = math.radians(angle)
    obj = bpy.data.objects.new(name, data)
    obj.rotation_euler = Vector(direction).to_track_quat('Z', 'Y').to_euler()
    return link(scene, obj)


def new_scene(name, width_px, height_px, tilt_deg, shift_y=0.0):
    scene = bpy.data.scenes.new(name)
    r = scene.render
    r.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = SAMPLES
    scene.cycles.use_denoising = True
    r.film_transparent = True
    r.resolution_x = width_px
    r.resolution_y = height_px
    r.resolution_percentage = 100
    r.image_settings.file_format = 'PNG'
    r.image_settings.color_mode = 'RGBA'
    r.image_settings.color_depth = '8'
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.look = 'None'

    world = bpy.data.worlds.new(name + ' World')
    world.use_nodes = True
    bg = world.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = linear('#3a3060')
    bg.inputs['Strength'].default_value = 0.7
    scene.world = world

    cam_data = bpy.data.cameras.new(name + ' Camera')
    cam_data.type = 'ORTHO'
    cam_data.ortho_scale = max(width_px, height_px) / PX_PER_UNIT
    cam_data.shift_y = shift_y
    cam = bpy.data.objects.new(name + ' Camera', cam_data)
    tilt = math.radians(tilt_deg)
    cam.location = (0, -60 * math.cos(tilt), 60 * math.sin(tilt))
    cam.rotation_euler = (math.pi / 2 - tilt, 0, 0)
    link(scene, cam)
    scene.camera = cam

    # Warm key light from the upper left, a soft lilac fill from the right and
    # a cyan rim from behind that matches the game's neon background
    sun(scene, 'Key', (-1.0, -1.2, 1.6), '#fff1e0', 3.2)
    sun(scene, 'Fill', (1.4, -0.8, 0.2), '#c9b8ff', 0.9, angle=30)
    sun(scene, 'Rim', (0.6, 1.6, 0.9), '#48dbfb', 3.0, angle=8)
    return scene


def build_cake(scene, blink):
    sponge = material('Sponge', '#ff7aa8', rough=0.75, sss=0.1, bump=0.25)
    cream = material('Cream', '#fff4f7', rough=0.45, sss=0.3)
    frosting = material('Frosting', '#fffafc', rough=0.25, coat=0.4, sss=0.25)
    cherry_mat = material('Cherry', '#d61f55', rough=0.12, coat=1.0, sss=0.2)
    stem_mat = material('Stem', '#5b8c3a', rough=0.6)
    eye_mat = material('Eye', '#1f1219', rough=0.15, coat=0.8)
    shine_mat = material('Eye Shine', '#ffffff', rough=0.2, emission='#ffffff', strength=2.0)
    cheek_mat = material('Cheek', '#ff6f96', rough=0.7)

    # Two sponge layers with a cream filling between them. Front face at y=-1.5.
    rounded_box(scene, 'Sponge Bottom', (4.0, 3.0, 1.25), (0, 0, -1.375), 0.4, sponge)
    rounded_box(scene, 'Cream', (4.08, 3.08, 0.3), (0, 0, -0.6), 0.15, cream)
    rounded_box(scene, 'Sponge Top', (4.0, 3.0, 1.75), (0, 0, 0.375), 0.4, sponge)

    # Frosting cap and drips as one metaball so they flow into each other
    mb = bpy.data.metaballs.new('Frosting')
    mb.resolution = 0.06
    mb.render_resolution = 0.03
    mb.threshold = 0.6
    cap = mb.elements.new(type='CUBE')
    cap.co = (0, 0, 1.3)
    cap.radius = 0.55
    cap.size_x, cap.size_y, cap.size_z = 1.75, 1.25, 0.06
    drips = [(-1.55, 0.75), (-0.95, 0.95), (0.0, 0.85), (1.0, 0.95), (1.6, 0.6)]
    for x, bottom in drips:
        d = mb.elements.new(type='CAPSULE')
        top = 1.15
        d.co = (x, -1.52, (top + bottom) / 2)
        d.radius = 0.2
        d.size_x = (top - bottom) / 2
        d.rotation = (math.cos(math.pi / 4), 0, math.sin(math.pi / 4), 0)  # capsule axis vertical
    obj = bpy.data.objects.new('Frosting', mb)
    link(scene, obj, frosting)

    # Sprinkles scattered over the top
    rng = random.Random(7)
    colors = ['#48dbfb', '#feca57', '#ff6b9d', '#1dd1a1', '#a29bfe', '#ff9f43']
    sprinkle_mats = [material('Sprinkle ' + c, c, rough=0.3, coat=0.5) for c in colors]
    for i in range(26):
        x = rng.uniform(-1.7, 1.7)
        y = rng.uniform(-1.25, 1.25)
        if abs(x) < 0.55 and abs(y) < 0.55:
            continue  # leave room for the cherry
        cylinder(scene, 'Sprinkle', 0.07, 0.38, (x, y, 1.86), sprinkle_mats[i % len(colors)],
                 segments=10, rotation=(math.pi / 2, 0, rng.uniform(0, math.pi)))

    sphere(scene, 'Cherry', 0.5, (0, 0.1, 2.25), cherry_mat)
    sphere(scene, 'Cherry Shine', 0.12, (-0.2, -0.28, 2.5), shine_mat, scale=(1, 0.5, 1))
    tube(scene, 'Stem', [(0, 0.1, 2.6), (0.12, 0.1, 2.95), (0.38, 0.1, 3.15)], 0.05, stem_mat)

    # Face on the front of the slice
    front = -1.52
    eye_z = 0.42
    if blink:
        for ex in (-0.72, 0.72):
            tube(scene, 'Closed Eye', arc((ex, front, eye_z + 0.12), 0.26, 200, 340, 16), 0.055, eye_mat)
    else:
        for ex in (-0.72, 0.72):
            sphere(scene, 'Eye', 0.3, (ex, front + 0.04, eye_z), eye_mat, scale=(0.95, 0.35, 1.1))
            sphere(scene, 'Eye Shine', 0.09, (ex - 0.1, front - 0.08, eye_z + 0.12), shine_mat, scale=(1, 0.5, 1))
    for cx in (-1.2, 1.2):
        sphere(scene, 'Cheek', 0.3, (cx, front + 0.05, eye_z - 0.38), cheek_mat, scale=(1.15, 0.18, 0.7))
    tube(scene, 'Smile', arc((0, front, eye_z - 0.18), 0.28, 205, 335, 16), 0.05, eye_mat)

    # Centre the body (not the cherry) on the sprite
    for obj in scene.objects:
        if obj.type in {'MESH', 'CURVE', 'META'}:
            obj.location.z += 0.2


def build_candle(scene):
    # Helical stripes: a band where fract(z / period + 2 * angle / 2pi) is small
    tile = CANDLE_TILE / 10
    period = (tile / 2) / math.cos(math.radians(CANDLE_TILT))
    wax = bpy.data.materials.new('Candle Wax')
    wax.use_nodes = True
    nodes, links = wax.node_tree.nodes, wax.node_tree.links
    p = nodes['Principled BSDF']
    p.inputs['Roughness'].default_value = 0.35
    p.inputs['Coat Weight'].default_value = 0.3
    p.inputs['Subsurface Weight'].default_value = 0.35
    p.inputs['Subsurface Radius'].default_value = (1.0, 0.35, 0.35)
    p.inputs['Subsurface Scale'].default_value = 0.15
    coord = nodes.new('ShaderNodeTexCoord')
    sep = nodes.new('ShaderNodeSeparateXYZ')
    links.new(coord.outputs['Object'], sep.inputs['Vector'])
    angle = nodes.new('ShaderNodeMath')
    angle.operation = 'ARCTAN2'
    links.new(sep.outputs['Y'], angle.inputs[0])
    links.new(sep.outputs['X'], angle.inputs[1])
    turn = nodes.new('ShaderNodeMath')
    turn.operation = 'DIVIDE'
    turn.inputs[1].default_value = math.pi
    links.new(angle.outputs[0], turn.inputs[0])
    zp = nodes.new('ShaderNodeMath')
    zp.operation = 'DIVIDE'
    zp.inputs[1].default_value = period
    links.new(sep.outputs['Z'], zp.inputs[0])
    add = nodes.new('ShaderNodeMath')
    add.operation = 'ADD'
    links.new(zp.outputs[0], add.inputs[0])
    links.new(turn.outputs[0], add.inputs[1])
    fract = nodes.new('ShaderNodeMath')
    fract.operation = 'FRACT'
    links.new(add.outputs[0], fract.inputs[0])
    # Soft-edged band covering a third of each period
    band = nodes.new('ShaderNodeMapRange')
    band.interpolation_type = 'SMOOTHSTEP'
    band.inputs['From Min'].default_value = 0.30
    band.inputs['From Max'].default_value = 0.34
    links.new(fract.outputs[0], band.inputs['Value'])
    mix = nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    mix.inputs['A'].default_value = linear('#fff0f5')
    mix.inputs['B'].default_value = linear('#ff5c93')
    links.new(band.outputs['Result'], mix.inputs['Factor'])
    links.new(mix.outputs['Result'], p.inputs['Base Color'])

    rim_wax = material('Melted Wax', '#ffd6e2', rough=0.25, coat=0.5, sss=0.45)
    pool = material('Wax Pool', '#ffd9de', rough=0.4, emission='#ffb27a', strength=0.12)
    wick_mat = material('Wick', '#3b2323', rough=0.8)
    ember = material('Ember', '#ff7a3d', emission='#ff7a3d', strength=6.0)

    radius = CANDLE_WIDTH / 20
    body = cylinder(scene, 'Candle', radius - 0.05, 60, (0, 0, -30), wax, segments=128)
    # Soft rounded lip where the wax has started to melt
    lip = body.modifiers.new('Melted Lip', 'BEVEL')
    lip.width = 0.35
    lip.segments = 8
    lip.limit_method = 'ANGLE'
    cylinder(scene, 'Wax Pool', radius - 0.45, 0.04, (0, 0, -0.005), pool, segments=96)

    # Wax drips down the front: tubes that taper from a wide overflow at the
    # lip to a rounded bead, half sunk into the candle
    for deg, length, width in [(-55, 1.6, 0.26), (-20, 2.6, 0.3), (14, 1.0, 0.22), (45, 2.1, 0.27)]:
        a = math.radians(deg)
        x, y = radius * 0.97 * math.sin(a), -radius * 0.97 * math.cos(a)
        # Starts on the top of the candle and rolls over the lip
        path = [(x * 0.88, y * 0.88, -0.06), (x * 0.97, y * 0.97, -0.12)]
        path += [(x, y, -0.25 - (length - 0.25) * t / 7) for t in range(8)]
        drip = tube(scene, 'Drip', path, width, rim_wax)
        drip.data.use_fill_caps = False
        for i, point in enumerate(drip.data.splines[0].points):
            point.radius = 1.4 - 0.75 * i / (len(path) - 1)
        sphere(scene, 'Drip Overflow', width * 1.4, path[0], rim_wax, scale=(1, 1, 0.6))
        sphere(scene, 'Drip Bead', width * 1.0, (x * 1.01, y * 1.01, -length), rim_wax)

    tube(scene, 'Wick', [(0, 0, -0.1), (0.06, 0, 0.3), (0.12, 0, 0.55), (0.04, 0, 0.8)], 0.07, wick_mat)
    sphere(scene, 'Ember', 0.07, (0.04, 0, 0.82), ember)


def render(scene, filename):
    scene.render.filepath = os.path.join(OUT, filename)
    bpy.ops.render.render(write_still=True, scene=scene.name)
    print('Rendered', scene.render.filepath)


def main():
    os.makedirs(OUT, exist_ok=True)
    default = bpy.context.scene

    cake_px = CAKE_SIZE * 4
    cake = new_scene('Cake', cake_px, cake_px, CAKE_TILT)
    build_cake(cake, blink=False)
    blink = new_scene('Cake Blink', cake_px, cake_px, CAKE_TILT)
    build_cake(blink, blink=True)

    # Wax end (world origin) lands CANDLE_ABOVE from the top of the image
    w = CANDLE_WIDTH * 4
    h = (CANDLE_ABOVE + 2 * CANDLE_TILE) * 4
    shift = -(h / 2 - CANDLE_ABOVE * 4) / max(w, h)
    candle = new_scene('Candle', w, h, CANDLE_TILT, shift_y=shift)
    build_candle(candle)

    # Drop Blender's startup scene and its default cube, camera and light
    for obj in list(default.objects):
        bpy.data.objects.remove(obj)
    bpy.data.scenes.remove(default)

    for scene, name in [(cake, 'cake.png'), (blink, 'cake-blink.png'), (candle, 'candle.png')]:
        render(scene, name)

    bpy.context.preferences.filepaths.save_version = 0  # no .blend1 backup
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'art', 'flappy-cake.blend'), compress=True)


main()
